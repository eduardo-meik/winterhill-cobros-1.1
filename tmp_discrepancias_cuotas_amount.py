#!/usr/bin/env python3
import csv
import os
import re
from collections import defaultdict

import requests
from dotenv import load_dotenv

load_dotenv()

URL = os.getenv("VITE_SUPABASE_URL")
KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
HEADERS = {"apikey": KEY, "Authorization": f"Bearer {KEY}"}

CSV_PATH = "curacion_bd_20260617/fee_curated_expanded_for_update.csv"
OUT_MD = "curacion_bd_20260617/reporte_discrepancias_cuotas_amount_2026.md"

# Discrepancias validadas manualmente por negocio (se excluyen del reporte de pendientes).
APPROVED_COUNT_RUNS_RAW = {
    "290304199",
}

APPROVED_AMOUNT_RUNS_RAW = {
    "229619365",
    "236819906",
    "23378477K",
    "25136110K",
    "228627224",
    "228787868",
    "233376280",
    "23341445K",
    "232512687",
    "234502999",
    "257344673",
    "247043241",
    "267648638",
    "253924985",
    "234340476",
}


def supabase_get(endpoint, params=None):
    r = requests.get(f"{URL}/rest/v1/{endpoint}", headers=HEADERS, params=params or {})
    r.raise_for_status()
    return r.json()


def supabase_get_all(endpoint, select="*", filters=None):
    rows = []
    offset = 0
    limit = 1000
    while True:
        params = {"select": select, "limit": str(limit), "offset": str(offset)}
        if filters:
            params.update(filters)
        data = supabase_get(endpoint, params)
        rows.extend(data)
        if len(data) < limit:
            break
        offset += limit
    return rows


def normalize_run(run_str):
    if not run_str:
        return ""
    return re.sub(r"[.\-\s]", "", str(run_str)).strip().upper().lstrip("0")


def to_int_amount(v):
    if v is None:
        return 0
    s = str(v).strip().replace("$", "").replace(",", "")
    if s == "":
        return 0
    try:
        return int(round(float(s)))
    except ValueError:
        return 0


def normalize_course_name(v):
    if not v:
        return ""
    s = " ".join(str(v).strip().upper().split())
    if not s:
        return ""
    if s.endswith(" A") or s.endswith(" B"):
        return s
    return f"{s} A"


APPROVED_COUNT_RUNS = {normalize_run(r) for r in APPROVED_COUNT_RUNS_RAW}
APPROVED_AMOUNT_RUNS = {normalize_run(r) for r in APPROVED_AMOUNT_RUNS_RAW}


if not os.path.exists(CSV_PATH):
    raise SystemExit(f"No existe CSV: {CSV_PATH}")

# 1) Cargar CSV
csv_rows = []
with open(CSV_PATH, encoding="utf-8-sig") as f:
    for r in csv.DictReader(f):
        csv_rows.append(r)

# 2) Estructuras CSV
csv_count_by_run = defaultdict(set)
csv_amount_by_key = {}
csv_course_by_key = {}
csv_name_by_run = {}

for r in csv_rows:
    run_raw = r.get("student_run_text", "")
    run_norm = normalize_run(run_raw)
    cuota_txt = (r.get("numero_cuota") or "").strip()
    if not run_norm or not cuota_txt:
        continue
    try:
        cuota = int(cuota_txt)
    except ValueError:
        continue

    csv_count_by_run[run_norm].add(cuota)
    csv_name_by_run[run_norm] = (r.get("student_nombre_text") or r.get("student_nombre_text_2") or "").strip()
    csv_amount_by_key[(run_norm, cuota)] = to_int_amount(r.get("amount"))
    csv_course_by_key[(run_norm, cuota)] = normalize_course_name(r.get("curso_nombre_text"))

# 3) Cargar students + fee 2026 BD
db_students = supabase_get_all("students", "id,run,whole_name")
student_id_to_run = {}
run_to_name_bd = {}
for s in db_students:
    run_norm = normalize_run(s.get("run"))
    sid = s.get("id")
    if sid and run_norm:
        student_id_to_run[sid] = run_norm
        if run_norm not in run_to_name_bd:
            run_to_name_bd[run_norm] = (s.get("whole_name") or "").strip()

db_fees = supabase_get_all(
    "fee",
    "id,student_id,numero_cuota,amount,curso_nombre_text,year",
    {"year": "eq.2026"},
)

# 4) Estructuras BD solo para runs presentes en CSV
csv_runs = set(csv_count_by_run.keys())
db_count_by_run = defaultdict(set)
db_amount_by_key = {}
db_course_by_key = {}

for f in db_fees:
    sid = f.get("student_id")
    cuota = f.get("numero_cuota")
    run_norm = student_id_to_run.get(sid)
    if not run_norm or run_norm not in csv_runs:
        continue
    if cuota is None:
        continue
    try:
        cuota_int = int(cuota)
    except ValueError:
        continue

    db_count_by_run[run_norm].add(cuota_int)
    db_amount_by_key[(run_norm, cuota_int)] = to_int_amount(f.get("amount"))
    db_course_by_key[(run_norm, cuota_int)] = normalize_course_name(f.get("curso_nombre_text"))

# 5) Discrepancias en numero de cuotas
count_discrepancies = []
for run_norm in sorted(csv_runs):
    c_csv = len(csv_count_by_run.get(run_norm, set()))
    c_db = len(db_count_by_run.get(run_norm, set()))
    if c_csv != c_db:
        count_discrepancies.append(
            {
                "run_norm": run_norm,
                "run": run_norm,
                "nombre": csv_name_by_run.get(run_norm) or run_to_name_bd.get(run_norm, ""),
                "cuotas_csv": c_csv,
                "cuotas_bd": c_db,
                "faltan_en_bd": sorted(csv_count_by_run.get(run_norm, set()) - db_count_by_run.get(run_norm, set())),
                "sobran_en_bd": sorted(db_count_by_run.get(run_norm, set()) - csv_count_by_run.get(run_norm, set())),
            }
        )

count_discrepancies_all = list(count_discrepancies)
count_discrepancies = [d for d in count_discrepancies_all if d["run_norm"] not in APPROVED_COUNT_RUNS]

# 6) Discrepancias de amount por estudiante
amount_mismatch_by_run = defaultdict(list)
for key, csv_amount in csv_amount_by_key.items():
    run_norm, cuota = key
    if key not in db_amount_by_key:
        continue
    db_amount = db_amount_by_key[key]
    if csv_amount != db_amount:
        amount_mismatch_by_run[run_norm].append(
            {"cuota": cuota, "amount_csv": csv_amount, "amount_bd": db_amount}
        )

amount_discrepancies = []
for run_norm, diffs in amount_mismatch_by_run.items():
    amount_discrepancies.append(
        {
            "run_norm": run_norm,
            "run": run_norm,
            "nombre": csv_name_by_run.get(run_norm) or run_to_name_bd.get(run_norm, ""),
            "cantidad_cuotas_con_diff": len(diffs),
            "detalles": sorted(diffs, key=lambda x: x["cuota"]),
        }
    )

amount_discrepancies.sort(key=lambda x: (-x["cantidad_cuotas_con_diff"], x["nombre"]))

amount_discrepancies_all = list(amount_discrepancies)
amount_discrepancies = [d for d in amount_discrepancies_all if d["run_norm"] not in APPROVED_AMOUNT_RUNS]

# 7) Discrepancias de curso por estudiante
course_mismatch_by_run = defaultdict(list)
for key, csv_course in csv_course_by_key.items():
    run_norm, cuota = key
    if key not in db_course_by_key:
        continue
    db_course = db_course_by_key[key]
    if csv_course != db_course:
        course_mismatch_by_run[run_norm].append(
            {"cuota": cuota, "curso_csv": csv_course, "curso_bd": db_course}
        )

course_discrepancies = []
for run_norm, diffs in course_mismatch_by_run.items():
    course_discrepancies.append(
        {
            "run_norm": run_norm,
            "run": run_norm,
            "nombre": csv_name_by_run.get(run_norm) or run_to_name_bd.get(run_norm, ""),
            "cantidad_cuotas_con_diff": len(diffs),
            "detalles": sorted(diffs, key=lambda x: x["cuota"]),
        }
    )

course_discrepancies.sort(key=lambda x: (-x["cantidad_cuotas_con_diff"], x["nombre"]))

# 8) Guardar reporte markdown
with open(OUT_MD, "w", encoding="utf-8") as f:
    f.write("# Discrepancias CSV vs BD (2026): Numero de Cuotas, Amount y Curso\n\n")
    f.write(f"- Estudiantes en CSV evaluados: {len(csv_runs)}\n")
    f.write(f"- Estudiantes con discrepancia en numero de cuotas: {len(count_discrepancies)}\n")
    f.write(f"- Estudiantes con discrepancia en amount: {len(amount_discrepancies)}\n\n")
    f.write(f"- Estudiantes con discrepancia en curso: {len(course_discrepancies)}\n\n")
    f.write(
        f"- Discrepancias en numero de cuotas validadas manualmente (excluidas): "
        f"{len(count_discrepancies_all) - len(count_discrepancies)}\n"
    )
    f.write(
        f"- Discrepancias en amount validadas manualmente (excluidas): "
        f"{len(amount_discrepancies_all) - len(amount_discrepancies)}\n\n"
    )

    f.write("## Discrepancias en Numero de Cuotas\n\n")
    if not count_discrepancies:
        f.write("Sin discrepancias.\n\n")
    else:
        f.write("| RUN | Estudiante | Cuotas CSV | Cuotas BD | Faltan en BD | Sobran en BD |\n")
        f.write("|---|---|---:|---:|---|---|\n")
        for row in count_discrepancies:
            f.write(
                f"| {row['run']} | {row['nombre']} | {row['cuotas_csv']} | {row['cuotas_bd']} | {row['faltan_en_bd']} | {row['sobran_en_bd']} |\n"
            )
        f.write("\n")

    f.write("## Discrepancias en Amount\n\n")
    if not amount_discrepancies:
        f.write("Sin discrepancias.\n")
    else:
        f.write("| RUN | Estudiante | Cuotas con diferencia de amount |\n")
        f.write("|---|---|---:|\n")
        for row in amount_discrepancies:
            f.write(
                f"| {row['run']} | {row['nombre']} | {row['cantidad_cuotas_con_diff']} |\n"
            )
        f.write("\n")

        f.write("### Detalle de amount por cuota\n\n")
        f.write("| RUN | Estudiante | Cuota | Amount CSV | Amount BD |\n")
        f.write("|---|---|---:|---:|---:|\n")
        for row in amount_discrepancies:
            for d in row["detalles"]:
                f.write(
                    f"| {row['run']} | {row['nombre']} | {d['cuota']} | {d['amount_csv']} | {d['amount_bd']} |\n"
                )

    f.write("\n## Discrepancias en Curso\n\n")
    if not course_discrepancies:
        f.write("Sin discrepancias.\n")
    else:
        f.write("| RUN | Estudiante | Cuotas con diferencia de curso |\n")
        f.write("|---|---|---:|\n")
        for row in course_discrepancies:
            f.write(
                f"| {row['run']} | {row['nombre']} | {row['cantidad_cuotas_con_diff']} |\n"
            )
        f.write("\n")

        f.write("### Detalle de curso por cuota\n\n")
        f.write("| RUN | Estudiante | Cuota | Curso CSV | Curso BD |\n")
        f.write("|---|---|---:|---|---|\n")
        for row in course_discrepancies:
            for d in row["detalles"]:
                f.write(
                    f"| {row['run']} | {row['nombre']} | {d['cuota']} | {d['curso_csv']} | {d['curso_bd']} |\n"
                )

print(f"Reporte generado: {OUT_MD}")
print(f"Estudiantes con discrepancia en numero de cuotas: {len(count_discrepancies)}")
print(f"Estudiantes con discrepancia en amount: {len(amount_discrepancies)}")
print(f"Estudiantes con discrepancia en curso: {len(course_discrepancies)}")
