#!/usr/bin/env python3
import csv
import os
import re
from collections import defaultdict
from datetime import datetime

import requests
from dotenv import load_dotenv

load_dotenv()

URL = os.getenv("VITE_SUPABASE_URL")
KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
HEADERS = {"apikey": KEY, "Authorization": f"Bearer {KEY}"}

CSV_PATH = "curacion_bd_20260617/amount_update.csv"
OUT_MD = "curacion_bd_20260617/reporte_discrepancias_amount_update.md"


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


def normalize_run(v):
    if not v:
        return ""
    return re.sub(r"[^0-9Kk]", "", str(v)).upper().lstrip("0")


def parse_amount(v):
    if v is None:
        return 0
    s = str(v).strip().replace("$", "").replace(" ", "")
    if not s:
        return 0

    # 133.126 -> miles con punto
    if re.fullmatch(r"\d{1,3}(?:\.\d{3})+", s):
        return int(s.replace(".", ""))

    # 133,126 -> miles con coma
    if re.fullmatch(r"\d{1,3}(?:,\d{3})+", s):
        return int(s.replace(",", ""))

    # 133126.00 o 133126,00 -> decimal
    if re.fullmatch(r"\d+[\.,]\d{1,2}", s):
        return int(float(s.replace(",", ".")))

    # 133126
    if re.fullmatch(r"\d+", s):
        return int(s)

    # Fallback: conservar solo digitos
    only_digits = re.sub(r"[^0-9]", "", s)
    if not only_digits:
        return 0
    try:
        return int(only_digits)
    except ValueError:
        return 0


# 1) Leer expected amount por RUN
expected_by_run = {}
with open(CSV_PATH, encoding="utf-8-sig", newline="") as f:
    dr = csv.DictReader(f)
    for r in dr:
        run_raw = (r.get("rut") or "").strip()
        run_norm = normalize_run(run_raw)
        if not run_norm:
            continue
        expected_by_run[run_norm] = {
            "run_raw": run_raw,
            "amount": parse_amount(r.get("amount")),
        }

# 2) Students
students = supabase_get_all("students", "id,run,whole_name")
run_to_student = {}
for s in students:
    run_norm = normalize_run(s.get("run"))
    if run_norm:
        run_to_student[run_norm] = {
            "student_id": s.get("id"),
            "run": s.get("run"),
            "name": s.get("whole_name") or "",
        }

# 3) fee ciclo 2026 (year=2026 OR year_academico=2026)
fees_year = supabase_get_all(
    "fee",
    "id,student_id,numero_cuota,amount,year,year_academico",
    {"year": "eq.2026"},
)
fees_yac = supabase_get_all(
    "fee",
    "id,student_id,numero_cuota,amount,year,year_academico",
    {"year_academico": "eq.2026"},
)

fees_by_id = {}
for r in fees_year + fees_yac:
    fees_by_id[r["id"]] = r
fees = list(fees_by_id.values())

fees_by_student = defaultdict(list)
for f in fees:
    sid = f.get("student_id")
    if sid:
        fees_by_student[sid].append(f)

# 4) Comparar
not_found_students = []
without_fees = []
mismatch_rows = []
summary_per_run = []

for run_norm, exp in sorted(expected_by_run.items()):
    st = run_to_student.get(run_norm)
    if not st:
        not_found_students.append({"run": exp["run_raw"], "expected_amount": exp["amount"]})
        continue

    sid = st["student_id"]
    student_fees = fees_by_student.get(sid, [])
    if not student_fees:
        without_fees.append(
            {
                "run": st["run"],
                "name": st["name"],
                "expected_amount": exp["amount"],
            }
        )
        continue

    bad = 0
    for fr in student_fees:
        db_amount = parse_amount(fr.get("amount"))
        if db_amount != exp["amount"]:
            bad += 1
            mismatch_rows.append(
                {
                    "run": st["run"],
                    "name": st["name"],
                    "cuota": fr.get("numero_cuota"),
                    "db_amount": db_amount,
                    "expected_amount": exp["amount"],
                    "fee_id": fr.get("id"),
                }
            )

    if bad > 0:
        summary_per_run.append(
            {
                "run": st["run"],
                "name": st["name"],
                "total_cuotas": len(student_fees),
                "cuotas_con_diff": bad,
                "expected_amount": exp["amount"],
            }
        )

summary_per_run.sort(key=lambda x: (-x["cuotas_con_diff"], x["name"]))
mismatch_rows.sort(key=lambda x: (x["name"], str(x["cuota"])))

# 5) Escribir reporte
with open(OUT_MD, "w", encoding="utf-8") as f:
    f.write("# Discrepancias de Amount vs amount_update.csv\n\n")
    f.write(f"Generado: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n\n")
    f.write(f"- RUT en amount_update.csv: {len(expected_by_run)}\n")
    f.write(f"- RUT no encontrados en students: {len(not_found_students)}\n")
    f.write(f"- Estudiantes sin cuotas en ciclo 2026: {len(without_fees)}\n")
    f.write(f"- Estudiantes con discrepancias de amount: {len(summary_per_run)}\n")
    f.write(f"- Cuotas con amount distinto: {len(mismatch_rows)}\n\n")

    f.write("## Estudiantes con Discrepancia\n\n")
    if not summary_per_run:
        f.write("Sin discrepancias de amount.\n\n")
    else:
        f.write("| RUN | Estudiante | Monto Esperado | Cuotas Totales | Cuotas con Diff |\n")
        f.write("|---|---|---:|---:|---:|\n")
        for r in summary_per_run:
            f.write(
                f"| {r['run']} | {r['name']} | {r['expected_amount']} | {r['total_cuotas']} | {r['cuotas_con_diff']} |\n"
            )
        f.write("\n")

    f.write("## Detalle por Cuota\n\n")
    if not mismatch_rows:
        f.write("Sin detalle: no hay cuotas con diferencias.\n\n")
    else:
        f.write("| RUN | Estudiante | Cuota | Amount BD | Amount Esperado | Fee ID |\n")
        f.write("|---|---|---:|---:|---:|---|\n")
        for d in mismatch_rows:
            f.write(
                f"| {d['run']} | {d['name']} | {d['cuota']} | {d['db_amount']} | {d['expected_amount']} | {d['fee_id']} |\n"
            )
        f.write("\n")

    f.write("## RUT no Encontrados en Students\n\n")
    if not not_found_students:
        f.write("Sin RUT faltantes.\n\n")
    else:
        f.write("| RUN CSV | Amount Esperado |\n")
        f.write("|---|---:|\n")
        for r in not_found_students:
            f.write(f"| {r['run']} | {r['expected_amount']} |\n")
        f.write("\n")

    f.write("## Estudiantes sin Cuotas 2026\n\n")
    if not without_fees:
        f.write("Sin estudiantes en este caso.\n")
    else:
        f.write("| RUN | Estudiante | Amount Esperado |\n")
        f.write("|---|---|---:|\n")
        for r in without_fees:
            f.write(f"| {r['run']} | {r['name']} | {r['expected_amount']} |\n")

print(f"Reporte generado: {OUT_MD}")
print(f"RUT CSV: {len(expected_by_run)}")
print(f"RUT no encontrados: {len(not_found_students)}")
print(f"Estudiantes con discrepancia: {len(summary_per_run)}")
print(f"Cuotas con diff: {len(mismatch_rows)}")
