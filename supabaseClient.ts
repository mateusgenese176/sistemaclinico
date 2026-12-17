
import { createClient } from '@supabase/supabase-js';

// Provided keys
const SUPABASE_URL = 'https://qwjbueqfirnnxqyeqgyz.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InF3amJ1ZXFmaXJubnhxeWVxZ3l6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjM5MzY4OTAsImV4cCI6MjA3OTUxMjg5MH0.zcvNfDJ5N7mcpPz4tF61oBFzsN5tTu1TqOw2lS4bg3g';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// Schema creation script including RPC functions for safe deletion
export const SCHEMA_SQL = `
-- 1. Create Tables (Idempotent)
create table if not exists users (
  id uuid default gen_random_uuid() primary key,
  username text unique not null,
  password text not null,
  role text not null check (role in ('admin', 'doctor', 'receptionist')),
  name text not null,
  crm text,
  created_at timestamptz default now()
);

create table if not exists patients (
  id uuid default gen_random_uuid() primary key,
  name text not null,
  dob date,
  cpf text,
  contact text,
  social_info text,
  tags text[],
  anthropometrics jsonb default '{}'::jsonb,
  address jsonb default '{}'::jsonb,
  photo_url text,
  created_at timestamptz default now()
);

-- Fix Columns if missing
do $$ 
begin 
  if not exists (select 1 from information_schema.columns where table_name='patients' and column_name='photo_url') then 
    alter table patients add column photo_url text; 
  end if; 
  if not exists (select 1 from information_schema.columns where table_name='patients' and column_name='address') then 
    alter table patients add column address jsonb default '{}'::jsonb; 
  end if;
  if not exists (select 1 from information_schema.columns where table_name='patients' and column_name='insurance_plan') then 
    alter table patients add column insurance_plan text; 
  end if;
  if not exists (select 1 from information_schema.columns where table_name='patients' and column_name='medical_history') then 
    alter table patients add column medical_history jsonb default '{}'::jsonb; 
  end if;
  if not exists (select 1 from information_schema.columns where table_name='anamneses' and column_name='status') then 
    alter table anamneses add column status text default 'final'; 
  end if;
  if not exists (select 1 from information_schema.columns where table_name='users' and column_name='crm') then 
    alter table users add column crm text; 
  end if;
end $$;

create table if not exists appointments (
  id uuid default gen_random_uuid() primary key,
  patient_id uuid references patients(id) on delete cascade,
  doctor_id uuid references users(id) on delete cascade,
  date date not null,
  start_time text not null,
  type text not null,
  plan text,
  price numeric,
  status text default 'scheduled',
  created_at timestamptz default now()
);

-- Fix Appointment Columns
do $$ 
begin 
  if not exists (select 1 from information_schema.columns where table_name='appointments' and column_name='plan') then 
    alter table appointments add column plan text; 
  end if;
  if not exists (select 1 from information_schema.columns where table_name='appointments' and column_name='price') then 
    alter table appointments add column price numeric; 
  end if;
end $$;

create table if not exists anamneses (
  id uuid default gen_random_uuid() primary key,
  patient_id uuid references patients(id) on delete cascade,
  doctor_id uuid references users(id) on delete cascade,
  soap jsonb not null,
  status text default 'final',
  created_at timestamptz default now()
);

create table if not exists documents (
  id uuid default gen_random_uuid() primary key,
  patient_id uuid references patients(id) on delete cascade,
  doctor_id uuid references users(id) on delete cascade,
  type text not null, -- 'prescription' or 'referral'
  content jsonb not null,
  created_at timestamptz default now()
);

create table if not exists messages (
  id uuid default gen_random_uuid() primary key,
  sender_id uuid references users(id) on delete cascade,
  receiver_id uuid references users(id) on delete cascade,
  content text not null,
  is_urgent boolean default false,
  created_at timestamptz default now()
);

-- Fix Messages Columns
do $$ 
begin 
  if not exists (select 1 from information_schema.columns where table_name='messages' and column_name='is_urgent') then 
    alter table messages add column is_urgent boolean default false; 
  end if;
end $$;

create table if not exists notifications (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references users(id) on delete cascade,
  content text not null,
  read boolean default false,
  created_at timestamptz default now()
);

-- 2. INITIAL ADMIN (If not exists)
insert into users (username, password, role, name) 
values ('admin', 'admin', 'admin', 'Administrator') 
on conflict (username) do nothing;

create table if not exists routines (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references users(id) on delete cascade,
  field_id text not null, -- 's', 'o', 'a', 'p'
  name text not null,
  shortcut text not null,
  content text not null,
  created_at timestamptz default now()
);

-- Fix routines Columns
do $$ 
begin 
  if not exists (select 1 from information_schema.columns where table_name='routines' and column_name='field_id') then 
    alter table routines add column field_id text; 
  end if;
end $$;

-- 3. RLS POLICIES (Allow all for this demo app)
alter table users enable row level security;
drop policy if exists "Public access users" on users;
create policy "Public access users" on users for all using (true);

alter table patients enable row level security;
drop policy if exists "Public access patients" on patients;
create policy "Public access patients" on patients for all using (true);

alter table appointments enable row level security;
drop policy if exists "Public access appointments" on appointments;
create policy "Public access appointments" on appointments for all using (true);

alter table anamneses enable row level security;
drop policy if exists "Public access anamneses" on anamneses;
create policy "Public access anamneses" on anamneses for all using (true);

alter table documents enable row level security;
drop policy if exists "Public access documents" on documents;
create policy "Public access documents" on documents for all using (true);

alter table messages enable row level security;
drop policy if exists "Public access messages" on messages;
create policy "Public access messages" on messages for all using (true);

alter table notifications enable row level security;
drop policy if exists "Public access notifications" on notifications;
create policy "Public access notifications" on notifications for all using (true);

alter table routines enable row level security;
drop policy if exists "Public access routines" on routines;
create policy "Public access routines" on routines for all using (true);

-- 4. POWERFUL DELETE FUNCTIONS (RPC)
create or replace function delete_user_fully(target_id uuid)
returns void as $$
begin
  delete from notifications where user_id = target_id;
  delete from messages where sender_id = target_id or receiver_id = target_id;
  delete from appointments where doctor_id = target_id;
  delete from anamneses where doctor_id = target_id;
  delete from documents where doctor_id = target_id;
  delete from users where id = target_id;
end;
$$ language plpgsql security definer;

create or replace function delete_patient_fully(target_id uuid)
returns void as $$
begin
  delete from appointments where patient_id = target_id;
  delete from anamneses where patient_id = target_id;
  delete from documents where patient_id = target_id;
  delete from patients where id = target_id;
end;
$$ language plpgsql security definer;

-- 5. ENABLE REALTIME (Critical for Chat)
begin;
  drop publication if exists supabase_realtime;
  create publication supabase_realtime;
commit;
alter publication supabase_realtime add table messages, notifications;
`;

export const api = {
  // Users
  getUsers: async () => supabase.from('users').select('*'),
  createUser: async (user: any) => supabase.from('users').insert(user),
  updateUser: async (id: string, updates: any) => supabase.from('users').update(updates).eq('id', id),
  
  deleteUser: async (id: string) => {
    const { error } = await supabase.rpc('delete_user_fully', { target_id: id });
    if (error) {
      console.warn("RPC delete failed, trying manual...", error);
      await supabase.from('notifications').delete().eq('user_id', id);
      await supabase.from('messages').delete().or(`sender_id.eq.${id},receiver_id.eq.${id}`);
      await supabase.from('appointments').delete().eq('doctor_id', id);
      await supabase.from('anamneses').delete().eq('doctor_id', id);
      await supabase.from('documents').delete().eq('doctor_id', id);
      return await supabase.from('users').delete().eq('id', id);
    }
    return { error };
  },
  
  // Patients
  getPatients: async () => supabase.from('patients').select('*').order('name'),
  getPatient: async (id: string) => supabase.from('patients').select('*').eq('id', id).single(),
  createPatient: async (patient: any) => supabase.from('patients').insert(patient),
  updatePatient: async (id: string, updates: any) => supabase.from('patients').update(updates).eq('id', id),
  
  deletePatient: async (id: string) => {
     const { error } = await supabase.rpc('delete_patient_fully', { target_id: id });
     if (error) {
       console.warn("RPC delete failed, trying manual...", error);
       await supabase.from('appointments').delete().eq('patient_id', id);
       await supabase.from('anamneses').delete().eq('patient_id', id);
       await supabase.from('documents').delete().eq('patient_id', id);
       return await supabase.from('patients').delete().eq('id', id);
     }
     return { error };
  },
  
  // Appointments
  getAppointments: async (date?: string, startDate?: string, endDate?: string) => {
    let query = supabase.from('appointments').select('*, patient:patients(name), doctor:users(name)');
    if (date) query = query.eq('date', date);
    if (startDate) query = query.gte('date', startDate);
    if (endDate) query = query.lte('date', endDate);
    return query;
  },
  
  createAppointment: async (apt: any) => {
    if (apt.doctor_id) {
      await supabase.from('notifications').insert({
        user_id: apt.doctor_id,
        content: `Nova consulta marcada: ${apt.date} às ${apt.start_time}`,
      });
    }
    return supabase.from('appointments').insert(apt);
  },
  
  updateAppointment: async (id: string, updates: any) => supabase.from('appointments').update(updates).eq('id', id),
  deleteAppointment: async (id: string) => supabase.from('appointments').delete().eq('id', id),

  // Anamnesis
  getAnamneses: async (patientId: string) => 
    supabase.from('anamneses')
      .select('*, doctor:users(name, crm)')
      .eq('patient_id', patientId)
      .order('created_at', { ascending: false }),
  
  getAnamnesis: async (id: string) => supabase.from('anamneses').select('*').eq('id', id).single(),
  createAnamnesis: async (data: any) => supabase.from('anamneses').insert(data).select(), 
  updateAnamnesis: async (id: string, data: any) => supabase.from('anamneses').update(data).eq('id', id),
  deleteAnamnesis: async (id: string) => supabase.from('anamneses').delete().eq('id', id),

  // Documents
  getDocuments: async (patientId: string) => 
    supabase.from('documents')
      .select('*, doctor:users(name, crm)')
      .eq('patient_id', patientId)
      .order('created_at', { ascending: false }),
  
  createDocument: async (data: any) => supabase.from('documents').insert(data),
  deleteDocument: async (id: string) => supabase.from('documents').delete().eq('id', id),

  // Chat
  getMessages: async (user1: string, user2: string) => {
    return supabase
      .from('messages')
      .select('*, sender:users(name)')
      .or(`and(sender_id.eq.${user1},receiver_id.eq.${user2}),and(sender_id.eq.${user2},receiver_id.eq.${user1})`)
      .order('created_at', { ascending: false })
      .limit(50);
  },
  
  sendMessage: async (msg: any) => supabase.from('messages').insert(msg).select(),
  deleteMessage: async (id: string) => supabase.from('messages').delete().eq('id', id),
  clearChat: async (user1: string, user2: string) => {
    return supabase
      .from('messages')
      .delete()
      .or(`and(sender_id.eq.${user1},receiver_id.eq.${user2}),and(sender_id.eq.${user2},receiver_id.eq.${user1})`);
  },

  // Notifications
  getNotifications: async (userId: string) => 
    supabase.from('notifications')
      .select('*')
      .eq('user_id', userId)
      .eq('read', false)
      .order('created_at', { ascending: false }),
  
  markNotificationRead: async (id: string) => supabase.from('notifications').update({ read: true }).eq('id', id),
  markAllNotificationsRead: async (userId: string) => supabase.from('notifications').update({ read: true }).eq('user_id', userId),

  // Routines (Anamnesis, Exam Routines, Custom Catalogs)
  getRoutines: async (userId: string, fieldId?: string) => {
    let query = supabase.from('routines').select('*').eq('user_id', userId);
    if (fieldId) query = query.eq('field_id', fieldId);
    return query.order('name');
  },
  createRoutine: async (routine: any) => supabase.from('routines').insert(routine).select().single(),
  updateRoutine: async (id: string, updates: any) => supabase.from('routines').update(updates).eq('id', id).select().single(),
  deleteRoutine: async (id: string) => supabase.from('routines').delete().eq('id', id),

  // Custom Exams Catalog in Supabase
  getCustomExamsCatalog: async (userId: string) => {
    return supabase
      .from('routines')
      .select('*')
      .eq('user_id', userId)
      .eq('field_id', 'custom_exams_catalog')
      .maybeSingle();
  },
  saveCustomExamsCatalog: async (userId: string, catalog: { laboratorial: string[]; imagem: string[] }) => {
    const { data: existing } = await supabase
      .from('routines')
      .select('id')
      .eq('user_id', userId)
      .eq('field_id', 'custom_exams_catalog')
      .maybeSingle();

    if (existing?.id) {
      return supabase
        .from('routines')
        .update({
          content: JSON.stringify(catalog),
          name: 'Catálogo de Exames Personalizados'
        })
        .eq('id', existing.id)
        .select()
        .single();
    } else {
      return supabase
        .from('routines')
        .insert({
          user_id: userId,
          field_id: 'custom_exams_catalog',
          name: 'Catálogo de Exames Personalizados',
          shortcut: '',
          content: JSON.stringify(catalog)
        })
        .select()
        .single();
    }
  },

  // Notifications creation helper (used for deterministic unpaid appointment alerts)
  createNotification: async (userId: string, content: string) =>
    supabase.from('notifications').insert({ user_id: userId, content, read: false }).select().single(),

  // Clinic-wide Financial Pricing Configuration in Supabase (stored in routines table)
  getFinancialPricingConfig: async () => {
    return supabase
      .from('routines')
      .select('*')
      .eq('field_id', 'financial_pricing_config')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
  },
  saveFinancialPricingConfig: async (userId: string, rules: any[]) => {
    const { data: existing } = await supabase
      .from('routines')
      .select('id')
      .eq('field_id', 'financial_pricing_config')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      return supabase
        .from('routines')
        .update({
          content: JSON.stringify(rules),
          name: 'Tabela Padrão de Planos e Consultas'
        })
        .eq('id', existing.id)
        .select()
        .single();
    } else {
      return supabase
        .from('routines')
        .insert({
          user_id: userId,
          field_id: 'financial_pricing_config',
          name: 'Tabela Padrão de Planos e Consultas',
          shortcut: '',
          content: JSON.stringify(rules)
        })
        .select()
        .single();
    }
  },

  // Clinic-wide Financial Repasses in Supabase (stored in routines table)
  getFinancialRepasses: async () => {
    return supabase
      .from('routines')
      .select('*')
      .eq('field_id', 'financial_repass_entry')
      .order('created_at', { ascending: false });
  },
  saveFinancialRepass: async (userId: string, repass: { id: string; description: string; date: string; content: string }) => {
    const isExistingUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(repass.id);
    if (isExistingUuid) {
      const { data: existing } = await supabase
        .from('routines')
        .select('id')
        .eq('id', repass.id)
        .maybeSingle();

      if (existing?.id) {
        return supabase
          .from('routines')
          .update({
            name: repass.description,
            shortcut: repass.date,
            content: repass.content
          })
          .eq('id', existing.id)
          .select()
          .single();
      }
    }

    return supabase
      .from('routines')
      .insert({
        user_id: userId,
        field_id: 'financial_repass_entry',
        name: repass.description,
        shortcut: repass.date,
        content: repass.content
      })
      .select()
      .single();
  },
  deleteFinancialRepass: async (id: string) => supabase.from('routines').delete().eq('id', id),
};