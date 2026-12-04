"""index.py <extracted csv dir> <out.json>: {fdcId: {d, kcal, p}} from SR Legacy CSV (nutrient 1008 kcal, 1003 protein)."""
import csv,json,sys
d=sys.argv[1]
food={r['fdc_id']:r['description'] for r in csv.DictReader(open(d+'/food.csv',encoding='utf-8'))}
out={k:{'d':v,'t':'SR Legacy','kcal':None,'p':None} for k,v in food.items()}
for r in csv.DictReader(open(d+'/food_nutrient.csv',encoding='utf-8')):
    f=out.get(r['fdc_id'])
    if not f: continue
    if r['nutrient_id']=='1008': f['kcal']=float(r['amount'])
    elif r['nutrient_id']=='1003': f['p']=float(r['amount'])
json.dump(out,open(sys.argv[2],'w'));print(len(out),'foods')
