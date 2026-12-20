/**
 * The food-suggestion gate (foodIdeas.tsx): the taste profile, better-order cards and any fasting
 * line mount behind it, and the profile's `eatingDisorderSafe` hides them all, at once (the pending
 * profile patch is on top of the profile this device knows).
 */
import { Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import type { Profile } from '@nokaru/shared';

import { FOOD_IDEAS, FoodIdea, foodIdeasHidden, type FoodIdeaKind } from '@/features/foods/foodIdeas';
import { useProfile } from '@/state/profile';

const BASE = { documentId: 'prof1', units: 'metric', timezone: 'UTC' } as unknown as Profile;
const show = (on: unknown) => act(() => useProfile.setState({ profile: { ...BASE, eatingDisorderSafe: on } as Profile }));

afterEach(() => useProfile.setState({ profile: null }));

describe('foodIdeasHidden', () => {
  it('only a literal true hides', () => {
    expect(foodIdeasHidden({ eatingDisorderSafe: true })).toBe(true);
    for (const v of [false, undefined, null, 'true', 1, {}]) expect(foodIdeasHidden({ eatingDisorderSafe: v })).toBe(false);
    expect(foodIdeasHidden(null)).toBe(false);
    expect(foodIdeasHidden(undefined)).toBe(false);
  });
});

describe('FoodIdea', () => {
  it('names exactly the three suggestions the owner decided on (food-ideas.md Q2)', () => {
    expect([...FOOD_IDEAS].sort()).toEqual(['betterOrders', 'fastingLine', 'tasteProfile']);
  });

  it.each(FOOD_IDEAS.map((k) => [k]))('%s shows by default, hides while the setting is on, and comes back when it is off', async (kind: FoodIdeaKind) => {
    await render(
      <FoodIdea kind={kind}>
        <Text>suggestion</Text>
      </FoodIdea>,
    );
    expect(screen.getByText('suggestion')).toBeOnTheScreen();
    await show(true);
    expect(screen.queryByText('suggestion')).toBeNull();
    await show(false);
    expect(screen.getByText('suggestion')).toBeOnTheScreen();
  });

  it('an older server that never sends the field hides nothing', async () => {
    useProfile.setState({ profile: BASE });
    await render(
      <FoodIdea kind="tasteProfile">
        <Text>suggestion</Text>
      </FoodIdea>,
    );
    expect(screen.getByText('suggestion')).toBeOnTheScreen();
  });
});
