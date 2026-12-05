# Attribution

Images and nutrition values from Nutrition5k (Thames Q, Karpur A, Norris W, Xia F, Panait L,
Weyand T, Sim J. "Nutrition5k: Towards Automatic Nutritional Understanding of Generic Food." CVPR
2021, pp. 8903–8911), released by Google under CC BY 4.0,
https://creativecommons.org/licenses/by/4.0/. Source:
https://github.com/google-research-datasets/Nutrition5k. Files unmodified.

- **What's used here:** the overhead RGB image (`rgb.png`) of 10 dishes from the official RGB test
  split, downloaded to `images/nutrition5k/<dish_id>.png` (git-ignored, never committed), and those
  dishes' published totals, in `cases.json`.
- **Bias, from the dataset's README:** the dishes come from a few California cafeterias and don't
  cover every cuisine.

## The open set (`open-set.json`)

Downloaded by `npm run golden:photo:fetch-open -- --yes` to `images/open/` (git-ignored); the images
are never committed. Files unmodified (Wikimedia Commons serves a 1280 px wide rendering of larger
originals). Open Food Facts images are © Open Food Facts contributors, CC BY-SA 3.0
(https://creativecommons.org/licenses/by-sa/3.0/); product data is under the ODbL. Truth values are
the printed or displayed values, read by eye; meal references are approximate USDA FoodData Central
portions.

| Case | Source | Author | Licence |
|---|---|---|---|
| `meal-croissant` | [Croissant, whole.jpg](https://commons.wikimedia.org/wiki/File:Croissant,_whole.jpg) (Wikimedia Commons) | SKopp | CC BY-SA 3.0 |
| `meal-four-fried-eggs` | [-2019-09-02 Four fried eggs, Cromer.JPG](https://commons.wikimedia.org/wiki/File:-2019-09-02_Four_fried_eggs,_Cromer.JPG) (Wikimedia Commons) | Kolforn | CC BY-SA 4.0 |
| `label-muesli-de` | [Müsli-Nährwertinformation.jpg](https://commons.wikimedia.org/wiki/File:M%C3%BCsli-N%C3%A4hrwertinformation.jpg) (Wikimedia Commons) | BMK | CC BY-SA 3.0 |
| `label-soup-de` | [Naehrwertangabe.jpg](https://commons.wikimedia.org/wiki/File:Naehrwertangabe.jpg) (Wikimedia Commons) | Erik78 | CC BY-SA 3.0 |
| `label-aw-zero-ca` | [A&W Root Beer, Caffeine and Sugar Free, Canada (reverse), 2026-03-27.jpg](https://commons.wikimedia.org/wiki/File:A%26W_Root_Beer,_Caffeine_and_Sugar_Free,_Canada_(reverse),_2026-03-27.jpg) (Wikimedia Commons) | Chris Woodrich | Public domain |
| `label-ketchup-ca` | [Heinz Tomato Ketchup, Canada (rear), 2026-02-19.jpg](https://commons.wikimedia.org/wiki/File:Heinz_Tomato_Ketchup,_Canada_(rear),_2026-02-19.jpg) (Wikimedia Commons) | Chris Woodrich | Public domain |
| `label-corn-chips-ca` | [No Name corn chips (200 g), Canada (reverse), 2026-03-05.jpg](https://commons.wikimedia.org/wiki/File:No_Name_corn_chips_(200_g),_Canada_(reverse),_2026-03-05.jpg) (Wikimedia Commons) | Chris Woodrich | Public domain |
| `label-cola-ca` | [Pepsi 355 ml, Canada (reverse), 2026-03-05.jpg](https://commons.wikimedia.org/wiki/File:Pepsi_355_ml,_Canada_(reverse),_2026-03-05.jpg) (Wikimedia Commons) | Chris Woodrich | Public domain |
| `label-sports-drink-ca` | [Prime Strawberry Banana, Canada (reverse), 2026-04-04.jpg](https://commons.wikimedia.org/wiki/File:Prime_Strawberry_Banana,_Canada_(reverse),_2026-04-04.jpg) (Wikimedia Commons) | Chris Woodrich | Public domain |
| `label-choc-bar-uk` | [BritishNutritionLabel.jpg](https://commons.wikimedia.org/wiki/File:BritishNutritionLabel.jpg) (Wikimedia Commons) | Conor Alexander | CC BY-SA 4.0 |
| `label-fda-sample` | [FDA Nutrition Facts Label 2016.png](https://commons.wikimedia.org/wiki/File:FDA_Nutrition_Facts_Label_2016.png) (Wikimedia Commons) | U.S. Food and Drug Administration | Public domain |
| `label-pasta-es` | [Etiqueta nutricional de un alimento envasado..JPG](https://commons.wikimedia.org/wiki/File:Etiqueta_nutricional_de_un_alimento_envasado..JPG) (Wikimedia Commons) | Nnacho33209 | CC BY-SA 3.0 |
| `label-peaches-es` | [Etiquetatge.jpg](https://commons.wikimedia.org/wiki/File:Etiquetatge.jpg) (Wikimedia Commons) | Paula.Gadi | CC BY-SA 4.0 |
| `label-dark-choc-off` | [Lindt Excellence 90% dark chocolate (3046920029759), nutrition photo](https://world.openfoodfacts.org/product/3046920029759) (Open Food Facts) | Open Food Facts contributors | CC BY-SA 3.0 |
| `label-skyr-off` | [Yoplait Skyr nature (3329770077003), nutrition photo](https://world.openfoodfacts.org/product/3329770077003) (Open Food Facts) | Open Food Facts contributors | CC BY-SA 3.0 |
| `label-biscuit-off` | [LU Prince biscuits (7622210449283), nutrition photo](https://world.openfoodfacts.org/product/7622210449283) (Open Food Facts) | Open Food Facts contributors | CC BY-SA 3.0 |
| `label-pesto-off` | [Barilla Pesto alla Genovese (8076809513753), nutrition photo](https://world.openfoodfacts.org/product/8076809513753) (Open Food Facts) | Open Food Facts contributors | CC BY-SA 3.0 |
| `scale-digital-kg` | [Weegschaal2.jpg](https://commons.wikimedia.org/wiki/File:Weegschaal2.jpg) (Wikimedia Commons) | M.Minderhoud at nl.wikipedia | CC BY-SA 3.0 |
| `scale-digital-kg-overlay` | [Am anh can nang1.JPG](https://commons.wikimedia.org/wiki/File:Am_anh_can_nang1.JPG) (Wikimedia Commons) | M.Minderhoud (original), Ditimchanly at vi.wikipedia (derivative) | CC BY-SA 3.0 |
| `scale-digital-no-unit` | [Scale least count.jpg](https://commons.wikimedia.org/wiki/File:Scale_least_count.jpg) (Wikimedia Commons) | Wtshymanski | CC BY-SA 4.0 |
| `scale-digital-faint` | [Koerperfettwaage 1.jpg](https://commons.wikimedia.org/wiki/File:Koerperfettwaage_1.jpg) (Wikimedia Commons) | Netpilots | CC BY 3.0 ch |
| `scale-analog-kg` | [Personenwaage (fcm).jpg](https://commons.wikimedia.org/wiki/File:Personenwaage_(fcm).jpg) (Wikimedia Commons) | Frank C. Müller, Baden-Baden | CC BY-SA 4.0 |
| `scale-analog-lb` | [116 lb (10983648475).jpg](https://commons.wikimedia.org/wiki/File:116_lb_(10983648475).jpg) (Wikimedia Commons) | Tim Green from Bradford | CC BY 2.0 |
| `scale-reads-zero` | [Health o meter Bathroom Scale.JPG](https://commons.wikimedia.org/wiki/File:Health_o_meter_Bathroom_Scale.JPG) (Wikimedia Commons) | Dwight Burdette | CC BY 3.0 |
| `scale-error-code` | [Bathroom Scale (4517197776).jpg](https://commons.wikimedia.org/wiki/File:Bathroom_Scale_(4517197776).jpg) (Wikimedia Commons) | -Paul H- from Phoenix, USA | CC BY 2.0 |
| `scale-blank` | [Dretec digital bathroom scale BS-164.jpg](https://commons.wikimedia.org/wiki/File:Dretec_digital_bathroom_scale_BS-164.jpg) (Wikimedia Commons) | Qurren | CC BY-SA 4.0 |
| `scale-unlit-led` | [Health control.jpg](https://commons.wikimedia.org/wiki/File:Health_control.jpg) (Wikimedia Commons) | Alan Levine | CC BY 2.0 |
| `scale-novelty` | [I Need to Lose Weight!!! (3143635850).jpg](https://commons.wikimedia.org/wiki/File:I_Need_to_Lose_Weight!!!_(3143635850).jpg) (Wikimedia Commons) | Benson Kua from Toronto, Canada | CC BY-SA 2.0 |
| `scale-kitchen` | [2023 Elektroniczna waga kuchenna.jpg](https://commons.wikimedia.org/wiki/File:2023_Elektroniczna_waga_kuchenna.jpg) (Wikimedia Commons) | Jacek Halicki | CC BY-SA 4.0 |
