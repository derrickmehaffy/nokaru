import { z } from 'zod';

import { sniffType, type EncodedImage } from '../../lib/image';
import { LabelValues, PhotoEstimate, type PhotoMode } from '../../shared/schemas';
import { lbToKg } from '../../shared/units';
import { MAX_TOKENS, OUTPUT_CAPS, errorInfo, itemsWithinCaps, unbilledUsage, usageOf, type Effort, type EstimateResult } from './index';
import { PHOTO_SYSTEM_PROMPT, photoUserPrompt } from './photo-prompt';
import { decodeUserText } from './prompt';
import { totalsOf } from '../../middlewares/validate-input';

/**
 * What the model is asked to return for a photo (structured output). One flat object, with the
 * field for each kind empty when unused, keeps the JSON schema simple; bounds are checked after
 * parsing, and the answer is then mapped to the shared `PhotoEstimate` union.
 */
export const ModelPhotoEstimate = z.object({
  kind: z.enum(['meal', 'label', 'scale', 'unknown']),
  items: z.array(z.object({ name: z.string(), portion: z.string(), calories: z.number(), proteinG: z.number() })),
  label: z.object({ servingSize: z.string(), kcalPerServing: z.number(), proteinPerServing: z.number() }).nullable(),
  scale: z.object({ value: z.number(), unit: z.enum(['lb', 'kg']) }).nullable(),
  confidence: z.enum(['high', 'medium', 'low']),
  notes: z.string(),
});
export type ModelPhotoEstimate = z.infer<typeof ModelPhotoEstimate>;

type ContentBlock =
  | { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg'; data: string } }
  | { type: 'text'; text: string };

export interface PhotoParseParams {
  model: string;
  max_tokens: number;
  system: string;
  messages: Array<{ role: 'user'; content: ContentBlock[] }>;
  output_config: { effort: Effort; format: unknown };
}

/** The part of the Anthropic client the photo estimator uses. Tests pass a fake. */
export interface PhotoClientLike {
  messages: {
    parse(params: PhotoParseParams): Promise<{
      stop_reason: string | null;
      parsed_output: ModelPhotoEstimate | null;
      usage: Parameters<typeof usageOf>[0]['usage'];
      model?: string;
    }>;
  };
}

export interface PhotoEstimateInput {
  /** The output of lib/image `normalize`: a JPEG with no metadata. */
  image: EncodedImage;
  mode: PhotoMode;
  note?: string;
  unitHint?: 'lb' | 'kg';
  /**
   * What an `auto` photo shows, for the fake estimator only (`X-Fake-Kind`, camera contract S3). The
   * controller passes it only while AI_FAKE is on; the real estimator never reads it.
   */
  fakeKind?: 'meal' | 'label' | 'scale' | 'unknown';
}

type Usage = NonNullable<EstimateResult['usage']>;

export type PhotoEstimateResult =
  | { status: 'ok'; estimate: PhotoEstimate; usage: Usage }
  | { status: 'failed'; error: 'model' | 'model_output_invalid'; usage?: Usage };

export interface PhotoEstimator {
  readonly model?: string;
  estimate(input: PhotoEstimateInput): Promise<PhotoEstimateResult>;
}

const MAX_REASON = 500;

/** The answer as a PhotoEstimate, or null when it breaks a cap. */
const toEstimate = (output: ModelPhotoEstimate, mode: PhotoMode): PhotoEstimate | null => {
  if (output.notes.length > OUTPUT_CAPS.notesChars) return null;
  // The model may echo the encoded note ("Mac &amp; cheese"): stored as the user wrote it (#226)
  const notes = decodeUserText(output.notes).trim() || null;
  const unknown = (reason: string | null): PhotoEstimate => ({
    kind: 'unknown',
    reason: (reason ?? 'No food, nutrition label or scale display in the photo.').slice(0, MAX_REASON),
  });

  // A mode other than auto restricts the kind: anything else is "not what was asked for"
  if (output.kind === 'unknown') return unknown(notes);
  if (mode !== 'auto' && output.kind !== mode) return unknown(`Expected a ${mode}, but the photo looks like a ${output.kind}.`);

  let candidate: unknown;
  switch (output.kind) {
    case 'meal': {
      if (output.items.length === 0 || !itemsWithinCaps(output.items)) return null;
      const items = output.items.map((i) => ({ ...i, name: decodeUserText(i.name).trim(), portion: decodeUserText(i.portion), calories: Math.round(i.calories), proteinG: Math.round(i.proteinG * 10) / 10 }));
      candidate = { kind: 'meal', items, ...totalsOf(items), confidence: output.confidence, notes };
      break;
    }
    case 'label': {
      if (!output.label) return null;
      const read = LabelValues.omit({ servingsEaten: true }).safeParse({ ...output.label, servingSize: typeof output.label.servingSize === 'string' ? decodeUserText(output.label.servingSize) : output.label.servingSize });
      if (!read.success) return null;
      candidate = { kind: 'label', ...read.data, confidence: output.confidence, notes };
      break;
    }
    case 'scale': {
      if (!output.scale || !Number.isFinite(output.scale.value)) return null;
      const { value, unit } = output.scale;
      candidate = { kind: 'scale', value, unit, weightKg: unit === 'lb' ? lbToKg(value) : value, confidence: output.confidence, notes };
      break;
    }
  }
  const parsed = PhotoEstimate.safeParse(candidate);
  return parsed.success ? parsed.data : null;
};

/**
 * The photo estimator: one vision call with structured output. It never sees anything but a
 * normalised JPEG (no metadata), and every answer passes the same output caps as text estimates:
 * an answer that breaks one fails (`model_output_invalid`) rather than being trimmed. Meal totals
 * are always the sums of the items.
 */
export function createPhotoEstimator(deps: {
  client: PhotoClientLike;
  model: string;
  effort?: Effort;
  formatFor?: (schema: typeof ModelPhotoEstimate) => unknown;
  onError?: (info: { name: string; status?: number }) => void;
}): PhotoEstimator {
  const format = deps.formatFor ? deps.formatFor(ModelPhotoEstimate) : { type: 'json_schema', schema: z.toJSONSchema(ModelPhotoEstimate) };

  return {
    model: deps.model,
    async estimate(input) {
      if (input.image.mime !== 'image/jpeg' || sniffType(input.image.buffer) !== 'jpeg') {
        throw new Error('The photo estimator only takes a normalised JPEG (lib/image normalize)');
      }

      let response: Awaited<ReturnType<PhotoClientLike['messages']['parse']>>;
      try {
        response = await deps.client.messages.parse({
          model: deps.model,
          max_tokens: MAX_TOKENS,
          system: PHOTO_SYSTEM_PROMPT,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: input.image.buffer.toString('base64') } },
                { type: 'text', text: photoUserPrompt({ mode: input.mode, note: input.note, unitHint: input.unitHint }) },
              ],
            },
          ],
          output_config: { effort: deps.effort ?? 'low', format },
        });
      } catch (error) {
        const info = errorInfo(error);
        deps.onError?.(info);
        const usage = unbilledUsage(info);
        return { status: 'failed', error: 'model', ...(usage ? { usage } : {}) };
      }

      const usage = usageOf(response);
      const output = response.stop_reason === 'refusal' ? null : response.parsed_output;
      const checked = output ? ModelPhotoEstimate.safeParse(output) : null;
      if (!checked?.success) return { status: 'failed', error: 'model', usage };

      const estimate = toEstimate(checked.data, input.mode);
      if (!estimate) return { status: 'failed', error: 'model_output_invalid', usage };
      return { status: 'ok', estimate, usage };
    },
  };
}
