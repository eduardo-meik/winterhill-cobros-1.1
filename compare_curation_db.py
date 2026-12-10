#!/usr/bin/env python3
"""
Compara el archivo curacion_bd_20260617/fee_curated_expanded_for_update.csv contra la tabla 'fee' (año 2026) en Supabase.
"""
import os
import csv
import json
import re
import requests
from datetime import datetime
from dotenv import load_dotenv

load_dotenv()

URL = os.getenv('VITE_SUPABASE_URL')
KEY = os.getenv('SUPABASE_SERVICE_ROLE_KEY')
HEADERS = {'apikey': KEY, 'Authorization': f'Bearer {KEY}'}

def supabase_get(endpoint, params=None):
    """GET request to Supabase REST API."""
    r = requests.get(f'{URL}/rest/v1/{endpoint}', headers=HEADERS, params=params or {})
    r.raise_for_status()
    return r.json()

def supabase_get_all(endpoint, select='*', filters=None):
    """GET all rows (handles pagination)."""
    all_data = []
    offset = 0
    limit = 1000
    while True:
        params = {'select': select, 'limit': str(limit), 'offset': str(offset)}
        if filters:
            params.update(filters)
        data = supabase_get(endpoint, params)
        all_data.extend(data)
        if len(data) < limit:
            break
        offset += limit
    return all_data

def normalize_run(run_str):
    """Normaliza RUN: elimina puntos, guión, espacios y ceros a la izquierda -> '253460377'"""
    if not run_str:
        return ''
    return re.sub(r'[.\-\s]', '', run_str).strip().upper().lstrip('0')

def parse_date(date_str):
    """Normaliza fecha a formato YYYY-MM-DD para comparación"""
    if not date_str:
        return ''
    # Si viene como YYYY-MM-DD
    if '-' in date_str:
        return date_str.strip()
    # Si viniera en otro formato se podría manejar aquí
    return date_str.strip()

# 1. Cargar archivo CSV
csv_path = 'curacion_bd_20260617/fee_curated_expanded_for_update.csv'
if not os.path.exists(csv_path):
    print(f"Error: No se encuentra el archivo {csv_path}")
    exit(1)

print(f"Cargando CSV '{csv_path}'...")
csv_records = []
with open(csv_path, encoding='utf-8-sig') as f:
    reader = csv.DictReader(f)
    for r in reader:
        csv_records.append(r)

print(f"Filas cargadas desde el CSV: {len(csv_records)}")

# Agrupar registros del CSV por (RUN_normalizado, numero_cuota)
csv_by_key = {}
for r in csv_records:
    run = normalize_run(r['student_run_text'])
    cuota = r['numero_cuota'].strip()
    if not run or not cuota:
        continue
    key = (run, int(cuota))
    csv_by_key[key] = {
        'run': r['student_run_text'].strip(),
        'nombre_estudiante': r['student_nombre_text_2'].strip(),
        'curso': r['curso_nombre_text'].strip(),
        'payment_method': r['payment_method'].strip(),
        'amount': int(r['amount'].strip()),
        'numero_cuota': int(cuota),
        'due_date': parse_date(r['due_date'])
    }

print(f"Cuotas únicas mapeadas del CSV: {len(csv_by_key)}")

# 2. Descargar estudiantes de la BD para mapear run -> id
print("\nDescargando estudiantes desde Supabase...")
db_students = supabase_get_all('students', 'id,run,whole_name')
print(f"Estudiantes cargados: {len(db_students)}")

student_id_to_run = {}
run_to_student_id = {}
student_whole_name = {}

for s in db_students:
    if s['run']:
        normalized = normalize_run(s['run'])
        student_id_to_run[s['id']] = normalized
        run_to_student_id[normalized] = s['id']
        student_whole_name[s['id']] = s['whole_name']

# 3. Descargar cuotas de la BD para el año 2026
print("\nDescargando cuotas (FEE) año 2026 desde Supabase...")
db_fees = supabase_get_all('fee', 'id,student_id,amount,due_date,payment_method,numero_cuota', {'year': 'eq.2026'})
print(f"Cuotas en BD encontradas para 2026: {len(db_fees)}")

db_by_key = {}
db_extra_fees_by_student = [] # Cuotas en BD para las cuales el student_id no tiene RUN o RUN no está en el CSV

for f in db_fees:
    student_id = f['student_id']
    if not student_id or student_id not in student_id_to_run:
        db_extra_fees_by_student.append(f)
        continue
    
    run = student_id_to_run[student_id]
    cuota = f['numero_cuota']
    
    if cuota is None:
        # Algunos registros podrían no tener cuota o ser matrícula/inscripción
        continue
        
    key = (run, int(cuota))
    
    # Podría haber duplicados en la BD por error de importaciones pasadas
    if key in db_by_key:
        # Almacenar en una lista dentro de db_by_key para detectar duplicados
        db_by_key[key].append(f)
    else:
        db_by_key[key] = [f]

# 4. Comparación de Cuotas
mismatches_fields = []  # Cuotas que coinciden en key pero difieren en valores
missing_in_db = []      # Cuotas en el CSV que no están en la BD
missing_in_csv = []     # Cuotas en la BD que no están en el CSV
duplicated_in_db = []   # Cuotas que tienen más de un registro en la BD para la misma key

print("\nRealizando comparaciones...")

# Comprobar registros de CSV contra BD
for key, csv_val in csv_by_key.items():
    run, cuota = key
    
    if key not in db_by_key:
        missing_in_db.append(csv_val)
        continue
        
    db_records = db_by_key[key]
    
    if len(db_records) > 1:
        duplicated_in_db.append({
            'csv': csv_val,
            'db_records': db_records
        })
    
    # Usamos el primer registro para la comparación de campos
    db_val = db_records[0]
    
    # Comparar campos
    diffs = {}
    
    # 1. Pago/Arancel (amount)
    csv_amount = csv_val['amount']
    db_amount = db_val['amount']
    # En la BD el amount podría venir como float/string o null, aseguramos int
    try:
        db_amount = int(float(db_amount)) if db_amount is not None else 0
    except ValueError:
        db_amount = 0
        
    if csv_amount != db_amount:
        diffs['amount'] = {'csv': csv_amount, 'db': db_amount}
        
    # 2. Método de pago
    csv_pm = csv_val['payment_method']
    db_pm = db_val['payment_method'] or 'NULL'
    if csv_pm != db_pm:
        diffs['payment_method'] = {'csv': csv_pm, 'db': db_pm}
        
    # 3. Fecha de vencimiento (due_date)
    csv_date = csv_val['due_date']
    db_date = db_val['due_date'] or ''
    if csv_date != db_date:
        diffs['due_date'] = {'csv': csv_date, 'db': db_date}
        
    if diffs:
        mismatches_fields.append({
            'key': key,
            'student_run': csv_val['run'],
            'student_name': csv_val['nombre_estudiante'],
            'curso': csv_val['curso'],
            'numero_cuota': cuota,
            'differences': diffs,
            'db_fee_id': db_val['id']
        })

# Comprobar registros de BD que no están en el CSV
for key, db_records in db_by_key.items():
    run, cuota = key
    if key not in csv_by_key:
        for f in db_records:
            student_id = f['student_id']
            missing_in_csv.append({
                'id': f['id'],
                'student_run': student_id_to_run.get(student_id, 'UNKNOWN'),
                'student_name': student_whole_name.get(student_id, 'UNKNOWN'),
                'numero_cuota': cuota,
                'amount': f['amount'],
                'payment_method': f['payment_method'],
                'due_date': f['due_date']
            })

# 5. Escribir reporte resumido y detallado
report_path = 'curacion_bd_20260617/reporte_discrepancias_2026.md'
print(f"\nGuardando reporte en '{report_path}'...")

with open(report_path, 'w', encoding='utf-8') as f:
    f.write("# Reporte de Discrepancias: CSV Curado vs Base de Datos (Año 2026)\n\n")
    f.write(f"Generado el: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n\n")
    
    f.write("## Resumen Ejecutivo\n\n")
    f.write(f"- **Cuotas analizadas en el CSV:** {len(csv_records)}\n")
    f.write(f"- **Cuotas analizadas en la BD (2026):** {len(db_fees)}\n")
    f.write(f"- **Cuotas del CSV no encontradas en la BD (Faltantes en BD):** {len(missing_in_db)}\n")
    f.write(f"- **Cuotas de la BD no encontradas en el CSV (Faltantes en CSV):** {len(missing_in_csv)}\n")
    f.write(f"- **Cuotas con discrepancias en sus valores (amount / payment_method / due_date):** {len(mismatches_fields)}\n")
    f.write(f"- **Cuotas duplicadas en la BD (misma combinación RUN + Cuota):** {len(duplicated_in_db)}\n\n")
    
    if mismatches_fields:
        f.write("## Detalle de Discrepancias de Campos\n")
        f.write("Las siguientes cuotas coinciden en RUN y Número de Cuota, pero difieren en uno o más valores:\n\n")
        f.write("| RUN Estudiante | Nombre Estudiante | Curso | Cuota | Campo | Valor CSV | Valor BD | ID Fee BD |\n")
        f.write("|---|---|---|---|---|---|---|---|\n")
        for m in mismatches_fields:
            name = m['student_name']
            run = m['student_run']
            curso = m['curso']
            cuota = m['numero_cuota']
            fee_id = m['db_fee_id']
            
            for field, diff in m['differences'].items():
                f.write(f"| {run} | {name} | {curso} | {cuota} | **{field}** | {diff['csv']} | {diff['db']} | `{fee_id}` |\n")
        f.write("\n")

    if missing_in_db:
        f.write("## Cuotas en el CSV que Faltan en la Base de Datos\n")
        f.write("Están en el archivo de actualización pero no se encontraron en la tabla `fee` para el RUN y número de cuota:\n\n")
        f.write("| RUN Estudiante | Nombre Estudiante | Curso | Cuota | Monto CSV | Método de Pago CSV | Vencimiento CSV |\n")
        f.write("|---|---|---|---|---|---|---|\n")
        for m in missing_in_db:
            f.write(f"| {m['run']} | {m['nombre_estudiante']} | {m['curso']} | {m['numero_cuota']} | {m['amount']} | {m['payment_method']} | {m['due_date']} |\n")
        f.write("\n")

    if missing_in_csv:
        f.write("## Cuotas en la Base de Datos que Faltan en el CSV\n")
        f.write("Existen en Supabase (para año 2026) pero no aparecen en la planilla CSV curada:\n\n")
        f.write("| RUN Estudiante | Nombre Estudiante | Cuota | Monto BD | Método de Pago BD | Vencimiento BD | ID Fee BD |\n")
        f.write("|---|---|---|---|---|---|---|\n")
        for m in missing_in_csv:
            f.write(f"| {m['student_run']} | {m['student_name']} | {m['numero_cuota']} | {m['amount']} | {m['payment_method']} | {m['due_date']} | `{m['id']}` |\n")
        f.write("\n")

    if duplicated_in_db:
        f.write("## Duplicados Detectados en la Base de Datos\n")
        f.write("Hay más de un registro de fee para la misma combinación de RUN y número de cuota en Supabase:\n\n")
        for d in duplicated_in_db:
            csv_val = d['csv']
            f.write(f"### RUN: {csv_val['run']} - {csv_val['nombre_estudiante']} (Cuota {csv_val['numero_cuota']})\n")
            f.write("- **CSV indica:** Monto: " + str(csv_val['amount']) + " | Medio: " + csv_val['payment_method'] + " | Fecha: " + csv_val['due_date'] + "\n")
            f.write("- **Registros encontrados en BD:**\n")
            for record in d['db_records']:
                f.write(f"  - ID: `{record['id']}` | Monto: {record['amount']} | Medio: {record['payment_method']} | Fecha: {record['due_date']}\n")
            f.write("\n")

print("Reporte generado exitosamente.")
print(f"Resumen de discrepancias encontradas:")
print(f"  - Discrepancias de campos: {len(mismatches_fields)}")
print(f"  - Faltantes en BD: {len(missing_in_db)}")
print(f"  - Faltantes en CSV: {len(missing_in_csv)}")
print(f"  - Duplicados en BD: {len(duplicated_in_db)}")
