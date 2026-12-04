import json,sys,urllib.request,urllib.parse
q=sys.argv[1]
url="https://api.nal.usda.gov/fdc/v1/foods/search?"+urllib.parse.urlencode({'query':q,'dataType':'SR Legacy','pageSize':int(sys.argv[2]) if len(sys.argv)>2 else 25,'api_key':'DEMO_KEY'})
r=urllib.request.urlopen(url); print('remaining',r.headers.get('x-ratelimit-remaining'))
for f in json.load(r)['foods']:
    n={str(x.get('nutrientNumber')):x.get('value') for x in f.get('foodNutrients',[])}
    print(f['fdcId'],f['description'],'|',n.get('208'),n.get('203'))
