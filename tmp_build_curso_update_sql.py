#!/usr/bin/env python3
import csv
from pathlib import Path

SRC = Path('curacion_bd_20260617/curso_update.csv')
OUT_SQL = Path('curacion_bd_20260617/tmp_curso_update_fee_2026.sql')
OUT_SUMMARY = Path('curacion_bd_20260617/tmp_curso_update_fee_2026_summary.txt')


def clean(v: str) -> str:
    if v is None:
        return ''
    s = str(v).strip()
    if s.startswith('="') and s.endswith('"'):
        s = s[2:-1]
    if s.startswith('"') and s.endswith('"'):
        s = s[1:-1]
    return s.strip()


def q(v: str) -> str:
    return "'" + v.replace("'", "''") + "'"


if not SRC.exists():
    raise SystemExit(f'No existe archivo: {SRC}')

rows = []
with SRC.open('r', encoding='utf-8-sig', newline='') as f:
    reader = csv.reader(f, delimiter='\t')
    header = next(reader, None)
    for r in reader:
        if len(r) < 3:
            continue
        curso_nombre_text = clean(r[0])
        fee_curso = clean(r[1])
        rut = clean(r[2])
        if not rut or not fee_curso:
            continue
        rows.append((rut, fee_curso, curso_nombre_text))

# Deduplicar por RUT y detectar conflicto
by_rut = {}
conflicts = []
for rut, fee_curso, curso_nombre_text in rows:
    key = rut.upper().strip()
    val = (fee_curso.strip(), curso_nombre_text.strip())
    if key in by_rut and by_rut[key] != val:
        conflicts.append((key, by_rut[key], val))
    by_rut[key] = val

if conflicts:
    with OUT_SUMMARY.open('w', encoding='utf-8') as f:
        f.write('CONFLICTOS DE RUT CON DISTINTOS CURSOS\n')
        for rut, a, b in conflicts[:50]:
            f.write(f'{rut}: {a} vs {b}\n')
    raise SystemExit(f'Se detectaron {len(conflicts)} conflictos de RUT. Revisa {OUT_SUMMARY}')

values_lines = []
for rut, (fee_curso, curso_nombre_text) in sorted(by_rut.items()):
    values_lines.append(f"        ({q(rut)}, {q(fee_curso)}::uuid, {q(curso_nombre_text)})")

values_sql = ',\n'.join(values_lines)

sql = f"""WITH mapping(rut, fee_curso, curso_nombre_text) AS (
    VALUES
{values_sql}
), normalized_mapping AS (
    SELECT
        rut,
        fee_curso,
        curso_nombre_text,
        upper(regexp_replace(rut, '[^0-9Kk]', '', 'g')) AS run_norm
    FROM mapping
), target_students AS (
    SELECT
        s.id AS student_id,
        s.run,
        nm.fee_curso,
        nm.curso_nombre_text
    FROM public.students s
    INNER JOIN normalized_mapping nm
      ON upper(regexp_replace(s.run, '[^0-9Kk]', '', 'g')) = nm.run_norm
), updated_fee AS (
    UPDATE public.fee f
    SET
      fee_curso = ts.fee_curso,
      curso_nombre_text = ts.curso_nombre_text,
      updated_at = NOW()
    FROM target_students ts
    WHERE f.student_id = ts.student_id
      AND (f.year_academico = 2026 OR f.year = 2026)
      AND (
        f.fee_curso IS DISTINCT FROM ts.fee_curso
        OR coalesce(f.curso_nombre_text, '') IS DISTINCT FROM coalesce(ts.curso_nombre_text, '')
      )
    RETURNING f.id
), matched_students AS (
    SELECT DISTINCT ts.run
    FROM target_students ts
), missing_runs AS (
    SELECT nm.rut
    FROM normalized_mapping nm
    LEFT JOIN matched_students ms ON ms.run = nm.rut
    WHERE ms.run IS NULL
)
SELECT
  (SELECT COUNT(*) FROM normalized_mapping) AS ruts_en_csv,
  (SELECT COUNT(DISTINCT student_id) FROM target_students) AS estudiantes_encontrados,
  (SELECT COUNT(*) FROM updated_fee) AS fees_actualizados,
  (SELECT COUNT(*) FROM missing_runs) AS ruts_no_encontrados,
  (SELECT json_agg(rut) FROM (SELECT rut FROM missing_runs ORDER BY rut LIMIT 50) t) AS muestra_ruts_no_encontrados;
"""

OUT_SQL.write_text(sql, encoding='utf-8')
OUT_SUMMARY.write_text(
    '\n'.join([
        f'Filas leidas CSV: {len(rows)}',
        f'RUT unicos: {len(by_rut)}',
        f'Archivo SQL: {OUT_SQL}',
    ]),
    encoding='utf-8',
)

print(f'OK: SQL generado en {OUT_SQL}')
print(f'RUT unicos: {len(by_rut)}')
