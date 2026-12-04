"""resync.py <section heading prefix> <chk.md> <chk.json>: replace that batch's tables in recipes.sources.md and its values in recipes.json with the dataset rebuild."""
import json,sys,re
head,md,js=sys.argv[1:4]
p='server/data/recipes.sources.md';s=open(p).read()
i=s.index('## '+head); j=s.find('\n## ',i+3); j=len(s) if j<0 else j
sec=s[i:j]; k=sec.index('\n### ')
s=s[:i]+sec[:k+1]+open(md).read().rstrip('\n')+'\n'+s[j:].lstrip('\n').join(['\n',''])  if j<len(s) else s[:i]+sec[:k+1]+open(md).read().rstrip('\n')+'\n'
open(p,'w').write(s)
d=json.load(open('server/data/recipes.json'));by={r['title']:r for r in json.load(open(js))}
raw=open('server/data/recipes.json').read()
for r in d:
    if r['title'] in by:
        for f in ('caloriesPerServing','proteinPerServing'):
            if r[f]!=by[r['title']][f]: print('change',r['title'],f,r[f],'->',by[r['title']][f]); r[f]=by[r['title']][f]
open('server/data/recipes.json','w').write(json.dumps(d,indent=2,ensure_ascii=False)+("\n" if raw.endswith("\n") else ""))
