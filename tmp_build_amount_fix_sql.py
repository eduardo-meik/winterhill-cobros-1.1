#!/usr/bin/env python3
import csv
import re
from pathlib import Path

SRC = Path('curacion_bd_20260617/amount_update.csv')
OUT_SQL = Path('curacion_bd_20260617/tmp_fix_amount_1331260_from_csv.sql')


def q(v: str) -> str:
    return "'" + str(v).replace("'", "''") + "'"


def norm_run(v: str) -> str:
    if not v:
        return ''
    return re.sub(r'[^0-9Kk]', '', str(v)).upper()


def parse_amount(v: str) -> int:
    s = str(v or '').strip().replace('$', '').replace('.', '').replace(',', '')
    if not s:
        return 0
    return int(float(s))


if not SRC.exists():
    raise SystemExit(f'No existe {SRC}')

mapping = {}
with SRC.open('r', encoding='utf-8-sig', newline='') as f:
    dr = csv.DictReader(f)
    for r in dr:
        run = norm_run((r.get('rut') or '').strip())
        if not run:
            continue
        mapping[run] = parse_amount(r.get('amount'))

values = []
for run, amount in sorted(mapping.items()):
    values.append(f"        ({q(run)}, {amount})")

sql = f"""WITH mapping(run_norm, expected_amount) AS (
    VALUES
{',\n'.join(values)}
), target_students AS (
    SELECT
      s.id AS student_id,
      s.run,
      m.expected_amount
    FROM public.students s
    JOIN mapping m
      ON upper(regexp_replace(s.run, '[^0-9Kk]', '', 'g')) = m.run_norm
), fee_scope AS (
    SELECT
      f.id,
      f.student_id,
      ts.expected_amount,
      COUNT(*) OVER (PARTITION BY f.student_id) AS cuotas_estudiante
    FROM public.fee f
    JOIN target_students ts ON ts.student_id = f.student_id
    WHERE (f.year = 2026 OR f.year_academico = 2026)
      AND f.numero_cuota IS NOT NULL
), updated AS (
    UPDATE public.fee f
    SET amount = fs.expected_amount,
        updated_at = NOW()
    FROM fee_scope fs
    WHERE f.id = fs.id
      AND fs.cuotas_estudiante > 1
      AND f.amount = 1331260
      AND f.amount <> fs.expected_amount
    RETURNING f.id, f.student_id, f.numero_cuota, f.amount
), missing_runs AS (
    SELECT m.run_norm
    FROM mapping m
    LEFT JOIN public.students s
      ON upper(regexp_replace(s.run, '[^0-9Kk]', '', 'g')) = m.run_norm
    WHERE s.id IS NULL
)
SELECT
  (SELECT COUNT(*) FROM mapping) AS ruts_csv,
  (SELECT COUNT(*) FROM target_students) AS estudiantes_mapeados,
  (SELECT COUNT(*) FROM updated) AS cuotas_actualizadas,
  (SELECT COUNT(DISTINCT student_id) FROM updated) AS estudiantes_actualizados,
  (SELECT COUNT(*) FROM missing_runs) AS ruts_no_encontrados,
  (SELECT json_agg(run_norm) FROM (SELECT run_norm FROM missing_runs ORDER BY run_norm LIMIT 50) x) AS muestra_ruts_no_encontrados;
"""

OUT_SQL.write_text(sql, encoding='utf-8')
print(f'OK SQL generado: {OUT_SQL}')
print(f'RUT unicos en CSV: {len(mapping)}')
