"""Build recipe JSON + sources markdown from a batch spec. Usage: build.py spec.py out_prefix"""
import json,sys,math,runpy
c=json.load(open('fdc/cache.json'))
import os
IDX='/home/dmehaffy/Documents/Lifestyle/.claude/worktrees/unruffled-hermann-287d4e/server/.tmp/fdc-sr-legacy/index.json'
if os.path.exists(IDX): c={**json.load(open(IDX)),**c}
spec=runpy.run_path(sys.argv[1])
SWAP="Swap the cut freely: filet, sirloin, flank, skirt and ribeye all work (ribeye adds the most kcal)."
POWDER="Macros use 120 kcal and 24 g protein per 31 g scoop of the vanilla powder; check your tub's label."
def r(x,n): return int(math.floor(x/n+0.5))*n
def fmt(x,s,n):
    # Two decimals, or more where two would round across the boundary the stored value rounds on.
    for d in range(2,7):
        if r(round(x,d)/s,n)==r(x/s,n): return f"{x:.{d}f}"
    return f"{x:.6f}"
recipes=[];md=[]
for i,rec in enumerate(spec['RECIPES'],1):
    tk=tp=0;rows=[]
    for qty,name,g,fdc,label in rec['ing']:
        if fdc is None: continue
        if fdc=='powder': k,p=120*g/31,24*g/31; src='label value (check yours)'
        else:
            f=c[str(fdc)]; k=f['kcal']*g/100; p=f['p']*g/100; src=str(fdc)
        tk+=k;tp+=p;rows.append((label or f"{qty} {name}".strip(),g,k,p,src))
    s=rec['servings']; kcal=r(tk/s,10); prot=int(math.floor(tp/s+0.5))
    summary=rec['summary']
    if rec.get('swap'): summary+=" "+SWAP
    if rec.get('powder'): summary+=" "+POWDER
    recipes.append({"title":rec['title'],"summary":summary,
      "ingredients":[{"qty":q,"name":n} for q,n,*_ in rec['ing']],
      "steps":rec['steps'],"prepMinutes":rec['min'],"servings":s,
      "caloriesPerServing":kcal,"proteinPerServing":prot,"tags":rec['tags']})
    head=f"### {rec['title']}: {kcal} kcal · {prot} g protein per serving · {rec['min']} min"+(f" · {s} servings" if s!=1 else "")
    md.append(head);md.append("| Ingredient | g | kcal | P g | FDC id |");md.append("|---|---|---|---|---|")
    for lab,g,k,p,src in rows: md.append(f"| {lab} | {g:g} | {k:.0f} | {p:.1f} | {src} |")
    md.append(f"| **Total{' (whole recipe)' if s!=1 else ''}** | | **{fmt(tk,s,10)}** | **{fmt(tp,s,1)}** | |")
    if rec.get('note'): md.append("");md.append(rec['note'])
    md.append("")
    print(f"{kcal:4d} {prot:3d}  {kcal and prot*100/kcal:4.1f}g/100  {rec['title']}  {rec['tags']}")
json.dump(recipes,open(sys.argv[2]+'.json','w'),indent=2,ensure_ascii=False)
open(sys.argv[2]+'.md','w').write("\n".join(md))
