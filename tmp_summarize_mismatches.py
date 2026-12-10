import os
import csv
import json
import re
import requests
from dotenv import load_dotenv

load_dotenv()

# We can reuse the comparison results we already computed, or parse from the generated report or re-run
# Let's count them programmatically from our mismatches list in a script

URL = os.getenv('VITE_SUPABASE_URL')
KEY = os.getenv('SUPABASE_SERVICE_ROLE_KEY')
HEADERS = {'apikey': KEY, 'Authorization': f'Bearer {KEY}'}

def supabase_get(endpoint, params=None):
    r = requests.get(f'{URL}/rest/v1/{endpoint}', headers=HEADERS, params=params or {})
    r.raise_for_status()
    return r.json()

def supabase_get_all(endpoint, select='*', filters=None):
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
    if not run_str:
        return ''
    return re.sub(r'[.\-\s]', '', run_str).strip().upper().lstrip('0')

csv_path = 'curacion_bd_20260617/fee_curated_expanded_for_update.csv'
csv_records = []
with open(csv_path, encoding='utf-8-sig') as f:
    reader = csv.DictReader(f)
    for r in reader:
        csv_records.append(r)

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
        'due_date': r['due_date'].strip()
    }

db_students = supabase_get_all('students', 'id,run,whole_name')
student_id_to_run = {s['id']: normalize_run(s['run']) for s in db_students if s['run']}
student_id_to_name = {s['id']: s['whole_name'] for s in db_students}

db_fees = supabase_get_all('fee', 'id,student_id,amount,due_date,payment_method,numero_cuota', {'year': 'eq.2026'})

db_by_key = {}
for f in db_fees:
    student_id = f['student_id']
    if not student_id or student_id not in student_id_to_run:
        continue
    run = student_id_to_run[student_id]
    cuota = f['numero_cuota']
    if cuota is None:
        continue
    key = (run, int(cuota))
    if key in db_by_key:
        db_by_key[key].append(f)
    else:
        db_by_key[key] = [f]

# Counts
amount_mismatches = 0
due_date_mismatches = 0
payment_method_mismatches = 0
mismatched_students = set()

for key, csv_val in csv_by_key.items():
    if key not in db_by_key:
        continue
    db_val = db_by_key[key][0]
    
    db_amount = int(float(db_val['amount'])) if db_val['amount'] is not None else 0
    csv_amount = csv_val['amount']
    
    db_pm = db_val['payment_method'] or 'NULL'
    csv_pm = csv_val['payment_method']
    
    db_date = db_val['due_date'] or ''
    csv_date = csv_val['due_date']
    
    has_diff = False
    if db_amount != csv_amount:
        amount_mismatches += 1
        has_diff = True
    if db_pm != csv_pm:
        payment_method_mismatches += 1
        has_diff = True
    if db_date != csv_date:
        due_date_mismatches += 1
        has_diff = True
        
    if has_diff:
        mismatched_students.add(csv_val['run'])

print(f"RESUMEN DETALLADO:")
print(f"Total de cuotas coincidentes con diferencias: {amount_mismatches + payment_method_mismatches + due_date_mismatches} instancias de campos distintos")
print(f" - Diferencias de monto (amount): {amount_mismatches}")
print(f" - Diferencias de método de pago (payment_method): {payment_method_mismatches}")
print(f" - Diferencias de fecha de vencimiento (due_date): {due_date_mismatches}")
print(f"Número de estudiantes únicos con diferencias: {len(mismatched_students)}")
