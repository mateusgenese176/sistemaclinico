import { api } from '../supabaseClient';
import { Appointment, FinancialRepass, PlanPricingRule } from '../types';

export const FINANCIAL_PRICING_STORAGE_KEY = 'genesis_financial_pricing_v1';
export const FINANCIAL_REPASSES_STORAGE_KEY = 'genesis_financial_repasses_v1';
const UNPAID_NOTIF_CHECK_PREFIX = 'genesis_unpaid_notif_checked_';

export const DEFAULT_PLAN_PRICING_RULES: PlanPricingRule[] = [
  {
    id: 'plan-particular',
    key: 'particular',
    label: 'Particular',
    firstPrice: 250,
    returnPrice: 0,
    continuityPrice: 150,
    expectedRepassPercent: 100,
  },
  {
    id: 'plan-unimed',
    key: 'unimed',
    label: 'Unimed',
    firstPrice: 180,
    returnPrice: 0,
    continuityPrice: 120,
    expectedRepassPercent: 85,
  },
  {
    id: 'plan-cartao-sao-gabriel',
    key: 'cartao_sao_gabriel',
    label: 'Cartão São Gabriel',
    firstPrice: 160,
    returnPrice: 0,
    continuityPrice: 100,
    expectedRepassPercent: 90,
  },
  {
    id: 'plan-select',
    key: 'select',
    label: 'Select',
    firstPrice: 170,
    returnPrice: 0,
    continuityPrice: 110,
    expectedRepassPercent: 85,
  },
  {
    id: 'plan-outro',
    key: 'outro',
    label: 'Outro Convênio',
    firstPrice: 150,
    returnPrice: 0,
    continuityPrice: 100,
    expectedRepassPercent: 80,
  },
];

export function formatCurrencyBRL(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatSafeDateBR(dateStr?: string): string {
  if (!dateStr) return '—';
  const clean = dateStr.split('T')[0];
  const parts = clean.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? dateStr : d.toLocaleDateString('pt-BR');
}

export function getPlanLabel(planKey: string | undefined, rules: PlanPricingRule[]): string {
  if (!planKey) return 'Particular';
  const found = rules.find(r => r.key.toLowerCase() === planKey.toLowerCase());
  if (found) return found.label;
  return planKey
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

export function getDefaultPriceForAppointment(
  planKey: string | undefined,
  aptType: string | undefined,
  rules: PlanPricingRule[]
): number {
  const normalizedPlan = (planKey || 'particular').toLowerCase();
  const rule =
    rules.find(r => r.key.toLowerCase() === normalizedPlan) ||
    rules.find(r => r.key === 'particular') ||
    DEFAULT_PLAN_PRICING_RULES[0];

  if (!rule) return 0;
  if (aptType === 'return') return Number(rule.returnPrice) || 0;
  if (aptType === 'continuity') return Number(rule.continuityPrice) || 0;
  return Number(rule.firstPrice) || 0;
}

export function getStoredPricingRules(): PlanPricingRule[] {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(FINANCIAL_PRICING_STORAGE_KEY) : null;
    if (!raw) return DEFAULT_PLAN_PRICING_RULES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // ignore
  }
  return DEFAULT_PLAN_PRICING_RULES;
}

export async function fetchPricingRulesFromSupabase(): Promise<PlanPricingRule[]> {
  try {
    const { data, error } = await api.getFinancialPricingConfig();
    if (!error && data?.content) {
      const parsed = JSON.parse(data.content);
      if (Array.isArray(parsed) && parsed.length > 0) {
        if (typeof window !== 'undefined') {
          localStorage.setItem(FINANCIAL_PRICING_STORAGE_KEY, JSON.stringify(parsed));
        }
        return parsed;
      }
    }
  } catch (err) {
    console.error('Erro ao buscar valores padrão no Supabase:', err);
  }
  return getStoredPricingRules();
}

export async function savePricingRulesToSupabase(
  userId: string | undefined,
  rules: PlanPricingRule[]
): Promise<PlanPricingRule[]> {
  if (typeof window !== 'undefined') {
    localStorage.setItem(FINANCIAL_PRICING_STORAGE_KEY, JSON.stringify(rules));
  }
  if (userId) {
    try {
      await api.saveFinancialPricingConfig(userId, rules);
    } catch (err) {
      console.error('Erro ao salvar valores padrão no Supabase:', err);
    }
  }
  return rules;
}

export function getStoredRepasses(): FinancialRepass[] {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(FINANCIAL_REPASSES_STORAGE_KEY) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // ignore
  }
  return [];
}

export async function fetchRepassesFromSupabase(): Promise<FinancialRepass[]> {
  try {
    const { data, error } = await api.getFinancialRepasses();
    if (!error && Array.isArray(data)) {
      const mapped: FinancialRepass[] = data
        .map((row: any) => {
          try {
            const parsed = JSON.parse(row.content);
            return {
              id: row.id,
              date: parsed.date || row.shortcut || (row.created_at ? row.created_at.split('T')[0] : ''),
              plan: parsed.plan || 'particular',
              description: parsed.description || row.name || 'Repasse',
              paymentMethod: parsed.paymentMethod || 'PIX',
              amount: Number(parsed.amount) || 0,
              linkedAppointmentIds: Array.isArray(parsed.linkedAppointmentIds) ? parsed.linkedAppointmentIds : [],
              notes: parsed.notes || '',
              createdBy: parsed.createdBy || '',
              createdAt: parsed.createdAt || row.created_at || new Date().toISOString(),
            } as FinancialRepass;
          } catch {
            return null;
          }
        })
        .filter((r): r is FinancialRepass => Boolean(r));

      if (typeof window !== 'undefined') {
        localStorage.setItem(FINANCIAL_REPASSES_STORAGE_KEY, JSON.stringify(mapped));
      }
      return mapped;
    }
  } catch (err) {
    console.error('Erro ao buscar repasses no Supabase:', err);
  }
  return getStoredRepasses();
}

export async function saveRepassToSupabase(
  userId: string | undefined,
  repass: FinancialRepass
): Promise<FinancialRepass> {
  const payloadContent = JSON.stringify({
    date: repass.date,
    plan: repass.plan,
    description: repass.description,
    paymentMethod: repass.paymentMethod,
    amount: Number(repass.amount) || 0,
    linkedAppointmentIds: repass.linkedAppointmentIds || [],
    notes: repass.notes || '',
    createdBy: repass.createdBy || '',
    createdAt: repass.createdAt || new Date().toISOString(),
  });

  let savedRepass = { ...repass };

  if (userId) {
    try {
      const { data, error } = await api.saveFinancialRepass(userId, {
        id: repass.id,
        description: repass.description,
        date: repass.date,
        content: payloadContent,
      });
      if (!error && data?.id) {
        savedRepass = { ...savedRepass, id: data.id };
      }
    } catch (err) {
      console.error('Erro ao salvar repasse no Supabase:', err);
    }
  }

  const current = getStoredRepasses();
  const idx = current.findIndex(r => r.id === repass.id || r.id === savedRepass.id);
  const updated =
    idx >= 0
      ? current.map((r, i) => (i === idx ? savedRepass : r))
      : [savedRepass, ...current];

  if (typeof window !== 'undefined') {
    localStorage.setItem(FINANCIAL_REPASSES_STORAGE_KEY, JSON.stringify(updated));
  }

  return savedRepass;
}

export async function deleteRepassFromSupabase(repassId: string): Promise<void> {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(repassId);
  if (isUuid) {
    try {
      await api.deleteFinancialRepass(repassId);
    } catch (err) {
      console.error('Erro ao excluir repasse do Supabase:', err);
    }
  }

  const current = getStoredRepasses().filter(r => r.id !== repassId);
  if (typeof window !== 'undefined') {
    localStorage.setItem(FINANCIAL_REPASSES_STORAGE_KEY, JSON.stringify(current));
  }
}

// ---------------- DETERMINISTIC UNPAID CONSULTATION DETECTION (NO AI) ----------------

export interface UnpaidAlertSummary {
  overdueAppointments: Appointment[]; // Past dates or today past start_time, status === 'scheduled'
  severeOverdue: Appointment[];       // > 7 days overdue
  recentOverdue: Appointment[];       // 1..7 days overdue
  todayDue: Appointment[];            // Today, start_time already passed
  missingPriceAppointments: Appointment[]; // Non-cancelled past/today with price <= 0 (when default > 0)
  totalUnpaidValue: number;
}

function getLocalTodayStr(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function analyzeUnpaidAppointments(
  appointments: Appointment[],
  rules: PlanPricingRule[] = DEFAULT_PLAN_PRICING_RULES,
  now: Date = new Date()
): UnpaidAlertSummary {
  const todayStr = getLocalTodayStr(now);
  const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const todayMidnight = new Date(`${todayStr}T00:00:00`).getTime();

  const overdueAppointments: Appointment[] = [];
  const severeOverdue: Appointment[] = [];
  const recentOverdue: Appointment[] = [];
  const todayDue: Appointment[] = [];
  const missingPriceAppointments: Appointment[] = [];

  for (const apt of appointments) {
    if (!apt || apt.status === 'cancelled') continue;
    const aptDate = (apt.date || '').split('T')[0];
    if (!aptDate) continue;

    const isPastDate = aptDate < todayStr;
    const isTodayPastTime = aptDate === todayStr && (apt.start_time || '00:00') <= currentHHMM;

    if ((isPastDate || isTodayPastTime) && Number(apt.price || 0) <= 0) {
      const expectedDefault = getDefaultPriceForAppointment(apt.plan, apt.type, rules);
      if (expectedDefault > 0) {
        missingPriceAppointments.push(apt);
      }
    }

    if (apt.status === 'scheduled' && (isPastDate || isTodayPastTime)) {
      overdueAppointments.push(apt);

      if (aptDate === todayStr) {
        todayDue.push(apt);
      } else {
        const aptMidnight = new Date(`${aptDate}T00:00:00`).getTime();
        const diffDays = Math.floor((todayMidnight - aptMidnight) / (1000 * 60 * 60 * 24));
        if (diffDays > 7) {
          severeOverdue.push(apt);
        } else {
          recentOverdue.push(apt);
        }
      }
    }
  }

  overdueAppointments.sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time));

  const totalUnpaidValue = overdueAppointments.reduce((sum, a) => sum + (Number(a.price) || 0), 0);

  return {
    overdueAppointments,
    severeOverdue,
    recentOverdue,
    todayDue,
    missingPriceAppointments,
    totalUnpaidValue,
  };
}

/**
 * Automatically creates a deterministic system notification in Supabase when unpaid overdue
 * consultations are detected, deduplicated once per day per user + unpaid count signature.
 */
export async function syncUnpaidConsultationsNotification(
  userId: string,
  userRole: string
): Promise<UnpaidAlertSummary | null> {
  if (!userId) return null;
  if (!['admin', 'receptionist', 'doctor'].includes(userRole)) return null;

  try {
    const [{ data: aptData }, rules] = await Promise.all([
      api.getAppointments(),
      fetchPricingRulesFromSupabase(),
    ]);

    const allAppointments = ((aptData as Appointment[]) || []).filter(apt =>
      userRole === 'doctor' ? apt.doctor_id === userId : true
    );

    const summary = analyzeUnpaidAppointments(allAppointments, rules);
    if (summary.overdueAppointments.length === 0) {
      return summary;
    }

    const todayStr = getLocalTodayStr();
    const signature = `${todayStr}:${summary.overdueAppointments.length}:${summary.totalUnpaidValue.toFixed(2)}`;
    const storageKey = `${UNPAID_NOTIF_CHECK_PREFIX}${userId}`;

    if (typeof window !== 'undefined' && localStorage.getItem(storageKey) === signature) {
      return summary;
    }

    const { data: existingNotifs } = await api.getNotifications(userId);
    const alreadyHasUnreadFinancialNotif = ((existingNotifs as any[]) || []).some(n =>
      typeof n.content === 'string' && n.content.startsWith('Alerta Financeiro:')
    );

    if (!alreadyHasUnreadFinancialNotif) {
      const count = summary.overdueAppointments.length;
      const msg =
        count === 1
          ? `Alerta Financeiro: 1 consulta realizada/vencida consta como não paga (${formatCurrencyBRL(summary.totalUnpaidValue)}).`
          : `Alerta Financeiro: ${count} consultas realizadas/vencidas constam como não pagas (${formatCurrencyBRL(summary.totalUnpaidValue)}).`;
      await api.createNotification(userId, msg);
    }

    if (typeof window !== 'undefined') {
      localStorage.setItem(storageKey, signature);
    }

    return summary;
  } catch (err) {
    console.warn('Erro ao verificar consultas não pagas:', err);
    return null;
  }
}
