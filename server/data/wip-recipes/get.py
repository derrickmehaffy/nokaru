import json,sys,urllib.request,os
ids=sys.argv[1:]
cache='fdc/cache.json'
c=json.load(open(cache)) if os.path.exists(cache) else {}
need=[i for i in ids if i not in c]
for k in range(0,len(need),20):
    chunk=need[k:k+20]
    url="https://api.nal.usda.gov/fdc/v1/foods?format=abridged&nutrients=208&nutrients=203&api_key=DEMO_KEY&"+"&".join("fdcIds="+i for i in chunk)
    r=urllib.request.urlopen(url); print('remaining',r.headers.get('x-ratelimit-remaining'),file=sys.stderr)
    for f in json.load(r):
        n={x['number']:x.get('amount') for x in f.get('foodNutrients',[])}
        c[str(f['fdcId'])]={'d':f['description'],'t':f['dataType'],'kcal':n.get('208'),'p':n.get('203')}
json.dump(c,open(cache,'w'),indent=0)
for i in ids: print(i, c.get(i))
