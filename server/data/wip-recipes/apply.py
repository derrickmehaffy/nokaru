"""apply.py <out_prefix|-> <section heading> [intro]: append a built batch to recipes.json + sources, and its titles to SHIPPED_TITLES. With '-', only sync SHIPPED_TITLES to recipes.json."""
import json,sys,re
pre,head=sys.argv[1],sys.argv[2] if len(sys.argv)>2 else ''
intro=sys.argv[3] if len(sys.argv)>3 else 'Same method as batch 1: USDA FoodData Central SR Legacy per ingredient on raw weights; kcal to the nearest 10, protein to the nearest 1 g.'
p='server/data/recipes.json';raw=open(p).read();d=json.loads(raw)
if pre!='-':
    new=json.load(open(pre+'.json'));t={r['title'] for r in d}
    assert not any(r['title'] in t for r in new)
    d+=new;open(p,'w').write(json.dumps(d,indent=2,ensure_ascii=False)+("\n" if raw.endswith("\n") else ""))
    s=open('server/data/recipes.sources.md').read().rstrip('\n')
    s+=f"\n\n## {head}\n\n{intro}\n\n"+open(pre+'.md').read().rstrip('\n')+"\n"
    open('server/data/recipes.sources.md','w').write(s)
tp='server/tests/api/recipes.test.ts';ts=open(tp).read()
m=re.search(r"const SHIPPED_TITLES: readonly string\[\] = \[\n(.*?)\];",ts,re.S)
have=re.findall(r'^  (".*"),$',m.group(1),re.M); have=[json.loads(x) for x in have]
add=[r['title'] for r in d[25:] if r['title'] not in have]
body=m.group(1)+"".join(f"  {json.dumps(x,ensure_ascii=False)},\n" for x in add)
ts=ts[:m.start(1)]+body+ts[m.end(1):]
open(tp,'w').write(ts);print('recipes',len(d),'shipped +',len(add))
