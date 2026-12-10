#!/usr/bin/env python3
import csv
import re
from pathlib import Path

SRC = Path('curacion_bd_20260617/fee_curated_expanded_for_update.csv')
OUT_SQL = Path('curacion_bd_20260617/tmp_course_text_align_from_curated.sql')


def norm_run(v: str) -> str:
    if not v:
        return ''
    return re.sub(r'[^0-9Kk]', '', v).upper()


def q(v: str) -> str:
    return "'" + str(v).replace("'", "''") + "'"


rows = []
with SRC.open('r', encoding='utf-8-sig', newline='') as f:
    dr = csv.DictReader(f)
    for r in dr:
        run = norm_run((r.get('student_run_text') or '').strip())
        cuota = (r.get('numero_cuota') or '').strip()
        curso = (r.get('curso_nombre_text') or '').strip()
        if not run or not cuota or not curso:
            continue
        try:
            cuota_i = int(cuota)
        except ValueError:
            continue
        rows.append((run, cuota_i, curso))

# keep one row per run+cuota
keyed = {}
for run, cuota_i, curso in rows:
    keyed[(run, cuota_i)] = curso

values = []
for (run, cuota_i), curso in sorted(keyed.items()):
    values.append(f"        ({q(run)}, {cuota_i}, {q(curso)})")

sql = f"""WITH mapping(run_norm, numero_cuota, curso_nombre_text) AS (
    VALUES
{',\n'.join(values)}
), target AS (
    SELECT
      f.id,
      m.curso_nombre_text
    FROM public.fee f
    JOIN public.students s ON s.id = f.student_id
    JOIN mapping m
      ON upper(regexp_replace(s.run, '[^0-9Kk]', '', 'g')) = m.run_norm
     AND f.numero_cuota::int = m.numero_cuota
    WHERE f.year = 2026
      AND coalesce(f.curso_nombre_text, '') IS DISTINCT FROM m.curso_nombre_text
), updated AS (
    UPDATE public.fee f
    SET curso_nombre_text = t.curso_nombre_text,
        updated_at = NOW()
    FROM target t
    WHERE f.id = t.id
    RETURNING f.id
)
SELECT COUNT(*) AS fees_actualizados FROM updated;
"""

OUT_SQL.write_text(sql, encoding='utf-8')
print(f'OK SQL: {OUT_SQL}')
print(f'rows_mapping: {len(keyed)}')
