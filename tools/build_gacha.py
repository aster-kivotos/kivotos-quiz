#!/usr/bin/env python3
"""gacha.html を作り直す: tools/gacha_tpl.html に 生徒プール(tools/gacha_pool.json) と
開催中の募集(gacha-banners.json) を埋め込む。募集の差し替えは gacha-banners.json を直してからこれを実行。"""
import json,os
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
t=open(os.path.join(R,'tools/gacha_tpl.html'),encoding='utf8').read()
pool=open(os.path.join(R,'tools/gacha_pool.json'),encoding='utf8').read().strip()
cfg=json.load(open(os.path.join(R,'gacha-banners.json'),encoding='utf8'))
assert cfg['period']['key'] and cfg['banners'], 'gacha-banners.json が不完全'
assert t.count('/*POOL*/')==1 and t.count('/*DEF*/')==1
t=t.replace('/*POOL*/',pool).replace('/*DEF*/',json.dumps(cfg,ensure_ascii=False))
open(os.path.join(R,'gacha.html'),'w',encoding='utf8').write(t)
print('gacha.html updated:',cfg['period']['label'],[b['pu'] for b in cfg['banners']])
