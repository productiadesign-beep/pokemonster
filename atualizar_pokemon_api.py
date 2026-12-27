#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Enriquece planilha-personagens.csv com dados da PokéAPI v2.
Requisitos: Python 3.10+, pandas, openpyxl.
Instalação: python -m pip install pandas openpyxl
Execução: python atualizar_pokemon_api.py
"""
import csv, json, re, time, unicodedata, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
import pandas as pd

BASE = "https://pokeapi.co/api/v2"
INPUT_CSV = Path("planilha-personagens.csv")
if not INPUT_CSV.exists():
    # alternativa para quando o CSV estiver em outra pasta: passe o caminho como argumento
    import sys
    if len(sys.argv) > 1:
        INPUT_CSV = Path(sys.argv[1])
if not INPUT_CSV.exists():
    raise SystemExit("Não encontrei planilha-personagens.csv. Coloque o CSV na mesma pasta do script ou passe o caminho como argumento.")
OUTPUT = INPUT_CSV.with_name("pokemon_atualizado.xlsx")
CACHE_FILE = INPUT_CSV.with_name("pokeapi_cache.json")
cache = {}
if CACHE_FILE.exists():
    try: cache = json.loads(CACHE_FILE.read_text(encoding="utf-8"))
    except Exception: cache = {}

def api(path):
    url = path if path.startswith("http") else BASE + "/" + path.strip("/") + "/"
    if url in cache: return cache[url]
    req = urllib.request.Request(url, headers={"User-Agent":"PokemonSpreadsheetEnricher/1.0 (educational project)"})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=30) as response:
                data = json.loads(response.read().decode("utf-8"))
            cache[url] = data
            return data
        except Exception as e:
            if attempt == 4:
                print("AVISO: falha ao consultar", url, "-", e)
                return None
            time.sleep(1.5 * (attempt + 1))
    return None

def norm(s):
    s = str(s or "").strip().lower()
    s = unicodedata.normalize("NFKD", s).encode("ascii","ignore").decode()
    return re.sub(r"[^a-z0-9]+","-",s).strip("-")

def localized(names, lang="pt"):
    for x in names or []:
        if x.get("language",{}).get("name") in (lang, "pt-br" if lang=="pt" else lang):
            return x.get("name","")
    return ""

def resource_names(items):
    return ", ".join(x.get("name","").replace("-"," ").title() for x in (items or []))

def slug_from_url(url):
    return url.rstrip("/").split("/")[-1]

def variant_suffix(row):
    form = norm(row.get("forma",""))
    rid = norm(row.get("id",""))
    src = norm(str(row.get("arquivo_de_origem","")).split("/")[-2] if "/" in str(row.get("arquivo_de_origem","")) else "")
    f = form
    aliases = [
        (("alola","alolan"), "alola"), (("galar","galarian"), "galar"),
        (("hisui","hisuian"), "hisui"), (("paldea","paldean"), "paldea"),
        (("mega shiny","mega-shiny"), "mega"), (("mega","mega"), "mega"),
        (("gmax","gigantamax","gigantamax"), "gmax"),
        (("black kyurem",), "black-kyurem"), (("white kyurem",), "white-kyurem"),
        (("dawn wings",), "dawn-wings"), (("dusk mane",), "dusk-mane"),
        (("ice rider",), "ice-rider"), (("shadow rider",), "shadow-rider"),
        (("primal",), "primal"), (("ash greninja",), "ash-greninja"),
    ]
    for keys, val in aliases:
        if any(k in f for k in keys) or val in rid:
            return val
    if f in ("x","y") or f.endswith("-x") or f.endswith("-y"):
        return f.split()[-1]
    # Use a meaningful source folder if it is a recognized API form suffix
    if src in ("alolan","galarian","hisui","paldea","mega","gmax","x","y","primal"):
        return {"alolan":"alola","galarian":"galar"}.get(src,src)
    return ""

def resolve_slug(row, names, species_num_by_slug):
    # Exact API slug in ID is the strongest match (excluding generic ids like shiny-12).
    rid = norm(row.get("id",""))
    if rid in names and not re.fullmatch(r"(shiny|mega|alolan|galarian|hisui|gmax|za|sza|sx|sy|unique|normal)(-\d+)?", rid):
        return rid
    try: n = int(float(row.get("numero")))
    except Exception: n = None
    if not n: return None
    suffix = variant_suffix(row)
    candidates = [slug for slug in names if species_num_by_slug.get(slug) == n]
    if suffix:
        exact = [s for s in candidates if s.endswith("-"+suffix) or s == suffix]
        if suffix == "mega":
            exact = [s for s in candidates if "-mega" in s]
        if exact:
            # choose a likely specific mega X/Y when the row label identifies it
            label = norm(str(row.get("forma",""))+" "+str(row.get("id","")))
            for s in exact:
                if ("-x" in label and s.endswith("-x")) or ("-y" in label and s.endswith("-y")):
                    return s
            return exact[0]
    # Forms that differ only in visual appearance (shiny/ZA/custom model) use the base species.
    base = [s for s in candidates if s == slug_from_url(names[s]["species"]["url"]) or
            (not any(k in s for k in ("-alola","-galar","-hisui","-paldea","-mega","-gmax","-primal","-dawn-wings","-dusk-mane","-ice-rider","-shadow-rider","-black-kyurem","-white-kyurem")))]
    return base[0] if base else (candidates[0] if candidates else None)

def fmt_type_relations(type_names, type_data):
    # Defensive: handle dual-type combinations with standard damage multipliers.
    mult = {}
    for t in type_names:
        d = type_data.get(t, {}).get("damage_relations", {})
        for k, factor in [("double_damage_from",2),("half_damage_from",0.5),("no_damage_from",0)]:
            for x in d.get(k,[]):
                name=x["name"]; mult[name]=mult.get(name,1)*factor
    weak2 = sorted(t for t,m in mult.items() if m == 2)
    weak4 = sorted(t for t,m in mult.items() if m == 4)
    resist05 = sorted(t for t,m in mult.items() if m == .5)
    resist025 = sorted(t for t,m in mult.items() if m == .25)
    immune = sorted(t for t,m in mult.items() if m == 0)
    # Include all 18 types so double-type interactions that cancel to neutral are excluded.
    return weak2, weak4, resist05, resist025, immune

df = pd.read_csv(INPUT_CSV, sep=None, engine="python", encoding="utf-8-sig")   # o CSV do jogo começa com BOM (para o Excel)
df = df.fillna("").astype(object)   # pandas 3: colunas de texto não aceitam números; object aceita os dois
# fetch resource names once, then detail resources for each national-dex number and candidate variants
listing = api("pokemon?limit=2000")
if not listing:
    raise SystemExit("Não foi possível acessar a PokéAPI. Verifique a internet e tente novamente.")
pokemon_names = {slug_from_url(x["url"]): x["url"] for x in listing["results"]}
print("Pokémon/formas disponíveis na API:", len(pokemon_names))
# Detail fetch for all names (parallel), needed to map forms to species number.
details = {}
def get_pokemon(slug):
    return slug, api(pokemon_names[slug])
with ThreadPoolExecutor(max_workers=10) as pool:
    futures = [pool.submit(get_pokemon, slug) for slug in pokemon_names]
    for i, fut in enumerate(as_completed(futures), 1):
        slug, obj = fut.result()
        if obj: details[slug] = obj
        if i % 100 == 0: print(f"Consultados {i}/{len(futures)} Pokémon/formas")
        if i % 50 == 0:
            CACHE_FILE.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
species_num_by_slug = {}
for slug, obj in details.items():
    try: species_num_by_slug[slug] = int(slug_from_url(obj["species"]["url"]))
    except Exception: pass

# Types and their damage relations
type_listing = api("type?limit=100")
type_data = {}
if type_listing:
    for item in type_listing["results"]:
        obj = api(item["url"])
        if obj: type_data[obj["name"]] = obj

# Fetch species once per species slug, plus each selected Pokémon/form details.
species_cache = {}
selected = []
for idx, row in df.iterrows():
    slug = resolve_slug(row, details, species_num_by_slug)
    pobj = details.get(slug) if slug else None
    if not pobj:
        selected.append((idx, None, None, None))
        continue
    species_slug = slug_from_url(pobj["species"]["url"])
    if species_slug not in species_cache:
        species_cache[species_slug] = api(pobj["species"]["url"])
    selected.append((idx, slug, pobj, species_cache.get(species_slug)))

# Pre-fetch move details for every unique move on selected Pokémon
move_slugs = set()
for _, slug, pobj, sp in selected:
    if pobj:
        for mv in pobj.get("moves",[]):
            move_slugs.add(slug_from_url(mv["move"]["url"]))
print("Ataques únicos a detalhar:", len(move_slugs))
move_data = {}
def get_move(slug):
    return slug, api("move/"+slug)
with ThreadPoolExecutor(max_workers=10) as pool:
    futures = [pool.submit(get_move, slug) for slug in sorted(move_slugs)]
    for i, fut in enumerate(as_completed(futures), 1):
        slug, obj = fut.result()
        if obj: move_data[slug] = obj
        if i % 100 == 0:
            print(f"Consultados {i}/{len(futures)} ataques")
            CACHE_FILE.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")

def pt_move(slug, obj):
    return localized(obj.get("names",[]),"pt") or slug.replace("-"," ").title()

# extra columns are initialized without erasing original columns
extra = [
'nome_ptbr','nome_ingles','nome_api','numero_pokedex_nacional','forma_api','tipo_1','tipo_2',
'hp_base_api','ataque_base','defesa_base','ataque_especial_base','defesa_especial_base','velocidade_base',
'total_stats_base','experiencia_base','altura_api_m','peso_api_kg','habilidades','habilidade_oculta',
'ataques_disponiveis','ataques_por_nivel','ataques_por_maquina','ataques_por_ovo','ataques_por_tutor',
'fraquezas_2x','fraquezas_4x','resistencias_0_5x','resistencias_0_25x','imunidades',
'habitat_api','cor','formato_corporal','geracao','taxa_captura','felicidade_base','taxa_crescimento',
'grupos_ovo','ciclo_ovo_passos','lendario','mitico','evolui_de','cadeia_evolutiva','taxa_genero',
'url_imagem_oficial','url_sprite','url_api_pokemon','url_api_especie','status_enriquecimento'
]
for c in extra:
    if c not in df.columns: df[c] = pd.Series([""] * len(df), index=df.index, dtype=object)
moves_rows=[]
for idx, slug, pobj, sp in selected:
    if not pobj or not sp:
        df.at[idx,'status_enriquecimento'] = "Não encontrado na PokéAPI (forma customizada ou fora do catálogo)"
        continue
    stats = {x["stat"]["name"]:x["base_stat"] for x in pobj.get("stats",[])}
    types = [x["type"]["name"] for x in pobj.get("types",[])]
    ability_names = [x["ability"]["name"].replace("-"," ").title() for x in pobj.get("abilities",[])]
    hidden = [x["ability"]["name"].replace("-"," ").title() for x in pobj.get("abilities",[]) if x.get("is_hidden")]
    species_num = int(slug_from_url(pobj["species"]["url"]))
    df.at[idx,'nome_ptbr'] = localized(sp.get("names",[]),"pt") or localized(sp.get("names",[]),"en") or sp.get("name","")
    df.at[idx,'nome_ingles'] = next((x["name"] for x in sp.get("names",[]) if x.get("language",{}).get("name")=="en"), sp.get("name","").replace("-"," ").title())
    df.at[idx,'nome_api'] = pobj.get("name","")
    df.at[idx,'numero_pokedex_nacional'] = species_num
    df.at[idx,'forma_api'] = slug
    df.at[idx,'tipo_1'] = types[0].title() if types else ""
    df.at[idx,'tipo_2'] = types[1].title() if len(types)>1 else ""
    for col, key in [('hp_base_api','hp'),('ataque_base','attack'),('defesa_base','defense'),('ataque_especial_base','special-attack'),('defesa_especial_base','special-defense'),('velocidade_base','speed')]:
        df.at[idx,col] = stats.get(key,"")
    df.at[idx,'total_stats_base'] = sum(stats.values())
    df.at[idx,'experiencia_base'] = pobj.get("base_experience","")
    df.at[idx,'altura_api_m'] = pobj.get("height",0)/10
    df.at[idx,'peso_api_kg'] = pobj.get("weight",0)/10
    df.at[idx,'habilidades'] = ", ".join(ability_names)
    df.at[idx,'habilidade_oculta'] = ", ".join(hidden)
    all_moves=[]; level_moves=[]; machine_moves=[]; egg_moves=[]; tutor_moves=[]
    for m in pobj.get("moves",[]):
        ms=slug_from_url(m["move"]["url"]); mo=move_data.get(ms,{})
        name=pt_move(ms,mo)
        all_moves.append(name)
        details_versions=m.get("version_group_details",[])
        methods=set()
        levels=[]
        for vd in details_versions:
            method=vd.get("move_learn_method",{}).get("name","")
            methods.add(method)
            if method=="level-up": levels.append(vd.get("level_learned_at",0))
        if "level-up" in methods: level_moves.append(f"{name} (nível {min(levels) if levels else '?'})")
        if "machine" in methods: machine_moves.append(name)
        if "egg" in methods: egg_moves.append(name)
        if "tutor" in methods: tutor_moves.append(name)
        for vd in details_versions:
            method=vd.get("move_learn_method",{}).get("name","")
            moves_rows.append({
                'id_pokemon_origem':df.at[idx,'id'],'nome_pokemon':df.at[idx,'nome_ptbr'] or df.at[idx,'nome'],
                'nome_ataque_ptbr':name,'nome_ataque_ingles':ms.replace("-"," ").title(),
                'tipo':mo.get('type',{}).get('name','').title(),
                'categoria':mo.get('damage_class',{}).get('name','').title(),
                'poder':mo.get('power') if mo else '', 'precisao':mo.get('accuracy') if mo else '',
                'pp':mo.get('pp') if mo else '', 'prioridade':mo.get('priority') if mo else '',
                'efeito':localized(mo.get('effect_entries',[])[0].get('language',[]) if False else [],'pt') if False else next((e.get('short_effect','') for e in mo.get('effect_entries',[]) if e.get('language',{}).get('name')=='en'), ''),
                'chance_efeito':mo.get('effect_chance',''),'aprendido_por':method,
                'nivel':vd.get('level_learned_at',0),'versao_jogo':vd.get('version_group',{}).get('name',''),
                'url_api_ataque':mo.get('url','')
            })
    df.at[idx,'ataques_disponiveis'] = " | ".join(all_moves)
    df.at[idx,'ataques_por_nivel'] = " | ".join(level_moves)
    df.at[idx,'ataques_por_maquina'] = " | ".join(machine_moves)
    df.at[idx,'ataques_por_ovo'] = " | ".join(egg_moves)
    df.at[idx,'ataques_por_tutor'] = " | ".join(tutor_moves)
    weak2, weak4, res05, res025, immune = fmt_type_relations(types,type_data)
    df.at[idx,'fraquezas_2x'] = ", ".join(weak2)
    df.at[idx,'fraquezas_4x'] = ", ".join(weak4)
    df.at[idx,'resistencias_0_5x'] = ", ".join(res05)
    df.at[idx,'resistencias_0_25x'] = ", ".join(res025)
    df.at[idx,'imunidades'] = ", ".join(immune)
    df.at[idx,'habitat_api'] = sp.get("habitat",{}).get("name","") if sp.get("habitat") else ""
    df.at[idx,'cor'] = sp.get("color",{}).get("name","") if sp.get("color") else ""
    df.at[idx,'formato_corporal'] = sp.get("shape",{}).get("name","") if sp.get("shape") else ""
    df.at[idx,'geracao'] = sp.get("generation",{}).get("name","") if sp.get("generation") else ""
    df.at[idx,'taxa_captura'] = sp.get("capture_rate","")
    df.at[idx,'felicidade_base'] = sp.get("base_happiness","")
    df.at[idx,'taxa_crescimento'] = sp.get("growth_rate",{}).get("name","") if sp.get("growth_rate") else ""
    df.at[idx,'grupos_ovo'] = resource_names(sp.get("egg_groups",[]))
    df.at[idx,'ciclo_ovo_passos'] = sp.get("hatch_counter","") 
    df.at[idx,'lendario'] = sp.get("is_legendary",False)
    df.at[idx,'mitico'] = sp.get("is_mythical",False)
    df.at[idx,'taxa_genero'] = sp.get("gender_rate","")
    df.at[idx,'url_imagem_oficial'] = pobj.get("sprites",{}).get("other",{}).get("official-artwork",{}).get("front_default","") or ""
    df.at[idx,'url_sprite'] = pobj.get("sprites",{}).get("front_default","") or ""
    df.at[idx,'url_api_pokemon'] = BASE+"/pokemon/"+slug+"/"
    df.at[idx,'url_api_especie'] = pobj.get("species",{}).get("url","")
    df.at[idx,'status_enriquecimento'] = "OK" + (" (forma visual aproximada)" if norm(df.at[idx,'forma']) in ("shiny","za","za-shiny") else "")

# Type effectiveness summary
types_rows=[]
for t,obj in type_data.items():
    rel=obj.get("damage_relations",{})
    types_rows.append({
        'tipo_pokemon':t.title(),
        'forte_contra':resource_names(rel.get("double_damage_to",[])),
        'fraco_contra':resource_names(rel.get("half_damage_to",[])),
        'sem_efeito_contra':resource_names(rel.get("no_damage_to",[])),
        'fraco_a':resource_names(rel.get("double_damage_from",[])),
        'resistente_a':resource_names(rel.get("half_damage_from",[])),
        'imune_a':resource_names(rel.get("no_damage_from",[]))
    })

# Evolution chains are added as a separate species-level reference sheet for clarity.
def walk_chain(node, out):
    name=node.get("species",{}).get("name","")
    out.append(name.replace("-"," ").title())
    for child in node.get("evolves_to",[]): walk_chain(child,out)
evo_cache={}
for _, slug, pobj, sp in selected:
    if not sp: continue
    species_name=sp.get("name","")
    if species_name not in evo_cache and sp.get("evolution_chain",{}).get("url"):
        evo=api(sp["evolution_chain"]["url"])
        names=[]
        if evo: walk_chain(evo.get("chain",{}),names)
        evo_cache[species_name]=" → ".join(names)
    df.loc[df.index==_, 'cadeia_evolutiva'] = evo_cache.get(species_name,"")
    df.loc[df.index==_, 'evolui_de'] = sp.get("evolves_from_species",{}).get("name","").replace("-"," ").title() if sp.get("evolves_from_species") else ""

# Save cache and workbook
CACHE_FILE.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
with pd.ExcelWriter(OUTPUT, engine="openpyxl") as writer:
    df.to_excel(writer, sheet_name="Pokémon", index=False)
    pd.DataFrame(moves_rows).drop_duplicates().to_excel(writer, sheet_name="Ataques", index=False)
    pd.DataFrame(types_rows).to_excel(writer, sheet_name="Tipos e vantagens", index=False)
    pd.DataFrame({
        "Informação":[
            "Dados consultados na PokéAPI v2.",
            "Fraquezas, resistências e imunidades calculadas combinando os tipos primário e secundário.",
            "Ataques incluem método/nível/versão de jogo quando fornecidos pela API; a lista varia conforme a geração/jogo.",
            "PokéAPI não fornece ambiente que favorece/desfavorece em combate. Para combate use fraquezas/resistências; habitat é ecológico.",
            "Formas shiny têm os mesmos atributos de batalha da forma equivalente; formas de jogos fora do catálogo podem ficar sem correspondência.",
            "Os campos de vida/ataque/defesa originais foram mantidos; os campos *_base_api são os atributos oficiais de base e não são a mesma escala dos valores do projeto.",
            "Fonte: https://pokeapi.co/docs/v2"
        ]
    }).to_excel(writer, sheet_name="Leia-me", index=False)
    wb=writer.book
    for ws in wb.worksheets:
        ws.freeze_panes="A2"
        ws.auto_filter.ref=ws.dimensions
        ws.sheet_view.showGridLines=False
        for col in ws.columns:
            letter=col[0].column_letter
            maxlen=max((len(str(c.value or "")) for c in list(col)[:150]), default=12)
            ws.column_dimensions[letter].width=min(max(maxlen+2,12),42)
print("Concluído:", OUTPUT)
print("Registros:", len(df), "| Ataques detalhados:", len(set(x.get("nome_ataque_ingles","") for x in moves_rows)))
