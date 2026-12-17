import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../supabaseClient';
import { Appointment, FinancialRepass, PlanPricingRule, User, UserRole } from '../types';
import {
  DollarSign,
  TrendingUp,
  TrendingDown,
  Calendar,
  Printer,
  CheckCircle,
  Clock,
  AlertTriangle,
  Plus,
  Pencil,
  Trash2,
  Link2,
  Search,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  X,
  Check,
  Ban,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../App';
import { useDialog } from '../components/Dialog';
import { getCachedLogoUrl, getAbsoluteLocalLogoUrl, REMOTE_LOGO_URL } from '../utils/logoCache';
import {
  DEFAULT_PLAN_PRICING_RULES,
  analyzeUnpaidAppointments,
  deleteRepassFromSupabase,
  fetchPricingRulesFromSupabase,
  fetchRepassesFromSupabase,
  formatCurrencyBRL,
  formatSafeDateBR,
  getDefaultPriceForAppointment,
  getPlanLabel,
  savePricingRulesToSupabase,
  saveRepassToSupabase,
  syncUnpaidConsultationsNotification,
} from '../data/financialData';

type PeriodMode = 'today' | 'month' | 'last30' | 'custom' | 'all';
type FinancialTab = 'overview' | 'consultations' | 'repasses' | 'pricing';
type ConsultationQuickFilter = 'all' | 'overdue' | 'unlinked' | 'paid' | 'pending';

function toLocalYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toLocalYM(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function shiftMonth(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return toLocalYM(d);
}

function getMonthBounds(ym: string): { start: string; end: string; label: string } {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(y, m, 0).getDate();
  const start = `${yStr}-${mStr}-01`;
  const end = `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`;
  const monthNames = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
  ];
  const label = `${monthNames[m - 1] || mStr}/${yStr}`;
  return { start, end, label };
}

function addDaysYMD(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return toLocalYMD(dt);
}

function diffDaysYMD(startYMD: string, endYMD: string): number {
  const [y1, m1, d1] = startYMD.split('-').map(Number);
  const [y2, m2, d2] = endYMD.split('-').map(Number);
  const t1 = new Date(y1, m1 - 1, d1).getTime();
  const t2 = new Date(y2, m2 - 1, d2).getTime();
  return Math.max(1, Math.round((t2 - t1) / (1000 * 60 * 60 * 24)) + 1);
}

function getAppointmentTypeLabel(type?: string): string {
  if (type === 'return') return 'Retorno';
  if (type === 'continuity') return 'Exame / Cont.';
  return '1ª Consulta';
}

function getDaysOverdue(aptDateYMD: string, todayYMD: string): number {
  const [y1, m1, d1] = aptDateYMD.split('-').map(Number);
  const [y2, m2, d2] = todayYMD.split('-').map(Number);
  const t1 = new Date(y1, m1 - 1, d1).getTime();
  const t2 = new Date(y2, m2 - 1, d2).getTime();
  return Math.max(0, Math.floor((t2 - t1) / (1000 * 60 * 60 * 24)));
}

function slugifyPlanKey(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || `plano_${Date.now()}`;
}

export default function FinancialDashboard() {
  const { user } = useAuth();
  const dialog = useDialog();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [repasses, setRepasses] = useState<FinancialRepass[]>([]);
  const [pricingRules, setPricingRules] = useState<PlanPricingRule[]>(DEFAULT_PLAN_PRICING_RULES);
  const [doctors, setDoctors] = useState<User[]>([]);

  // Active workspace tab
  const [activeTab, setActiveTab] = useState<FinancialTab>('overview');

  // Period & global filters
  const todayStr = toLocalYMD(new Date());
  const currentMonthStr = toLocalYM(new Date());
  const [periodMode, setPeriodMode] = useState<PeriodMode>('month');
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthStr);
  const [customStart, setCustomStart] = useState<string>(`${currentMonthStr}-01`);
  const [customEnd, setCustomEnd] = useState<string>(todayStr);

  const [doctorFilter, setDoctorFilter] = useState<string>(
    user?.role === UserRole.DOCTOR ? user.id : 'all'
  );
  const [planFilter, setPlanFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'scheduled'>('all');

  // Consultations tab controls
  const [consultSearch, setConsultSearch] = useState('');
  const [consultQuickFilter, setConsultQuickFilter] = useState<ConsultationQuickFilter>('all');
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [editingPriceValue, setEditingPriceValue] = useState<string>('');

  // Repass modal state
  const [isRepassModalOpen, setIsRepassModalOpen] = useState(false);
  const [editingRepassId, setEditingRepassId] = useState<string | null>(null);
  const [repassDate, setRepassDate] = useState<string>(todayStr);
  const [repassPlan, setRepassPlan] = useState<string>('unimed');
  const [repassDesc, setRepassDesc] = useState<string>('');
  const [repassMethod, setRepassMethod] = useState<string>('Transferência Bancária');
  const [repassAmount, setRepassAmount] = useState<string>('');
  const [repassNotes, setRepassNotes] = useState<string>('');
  const [repassLinkedIds, setRepassLinkedIds] = useState<string[]>([]);
  const [repassMarkAsPaid, setRepassMarkAsPaid] = useState<boolean>(true);
  const [repassSearch, setRepassSearch] = useState<string>('');
  const [repassShowAlreadyLinked, setRepassShowAlreadyLinked] = useState<boolean>(false);
  const [savingRepass, setSavingRepass] = useState<boolean>(false);

  // Linked consultations preview modal for repass row
  const [inspectRepass, setInspectRepass] = useState<FinancialRepass | null>(null);

  // Pricing rules editor state
  const [draftRules, setDraftRules] = useState<PlanPricingRule[]>(DEFAULT_PLAN_PRICING_RULES);
  const [newPlanLabel, setNewPlanLabel] = useState('');
  const [newPlanFirst, setNewPlanFirst] = useState('200');
  const [newPlanReturn, setNewPlanReturn] = useState('0');
  const [newPlanCont, setNewPlanCont] = useState('120');
  const [newPlanPercent, setNewPlanPercent] = useState('85');
  const [savingPricing, setSavingPricing] = useState(false);
  const [applyingBatchDefaults, setApplyingBatchDefaults] = useState(false);

  useEffect(() => {
    if (user?.role === UserRole.DOCTOR) {
      setDoctorFilter(user.id);
    }
  }, [user?.id, user?.role]);

  useEffect(() => {
    loadAllData();
  }, []);

  const loadAllData = async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const [{ data: aptData }, { data: usersData }, rules, repassList] = await Promise.all([
        api.getAppointments(),
        api.getUsers(),
        fetchPricingRulesFromSupabase(),
        fetchRepassesFromSupabase(),
      ]);

      setAppointments((aptData as Appointment[]) || []);
      const docList = ((usersData as User[]) || []).filter(u => u.role === UserRole.DOCTOR);
      setDoctors(docList);
      setPricingRules(rules);
      setDraftRules(rules.map(r => ({ ...r })));
      setRepasses(repassList);

      if (user?.id) {
        await syncUnpaidConsultationsNotification(user.id, user.role);
        window.dispatchEvent(new Event('genesis-financial-updated'));
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Resolve active period date range
  const periodRange = useMemo(() => {
    if (periodMode === 'today') {
      return {
        start: todayStr,
        end: todayStr,
        label: `Hoje (${formatSafeDateBR(todayStr)})`,
        prevStart: addDaysYMD(todayStr, -1),
        prevEnd: addDaysYMD(todayStr, -1),
        prevLabel: 'Ontem',
      };
    }
    if (periodMode === 'month') {
      const { start, end, label } = getMonthBounds(selectedMonth);
      const prevYM = shiftMonth(selectedMonth, -1);
      const prevBounds = getMonthBounds(prevYM);
      return {
        start,
        end,
        label,
        prevStart: prevBounds.start,
        prevEnd: prevBounds.end,
        prevLabel: prevBounds.label,
      };
    }
    if (periodMode === 'last30') {
      const start = addDaysYMD(todayStr, -29);
      const end = todayStr;
      return {
        start,
        end,
        label: `Últimos 30 dias (${formatSafeDateBR(start)} – ${formatSafeDateBR(end)})`,
        prevStart: addDaysYMD(start, -30),
        prevEnd: addDaysYMD(start, -1),
        prevLabel: '30 dias anteriores',
      };
    }
    if (periodMode === 'custom') {
      const s = customStart <= customEnd ? customStart : customEnd;
      const e = customStart <= customEnd ? customEnd : customStart;
      const days = diffDaysYMD(s, e);
      return {
        start: s,
        end: e,
        label: `${formatSafeDateBR(s)} até ${formatSafeDateBR(e)}`,
        prevStart: addDaysYMD(s, -days),
        prevEnd: addDaysYMD(s, -1),
        prevLabel: `${days} dias anteriores`,
      };
    }
    return {
      start: '',
      end: '',
      label: 'Todo o Período',
      prevStart: '',
      prevEnd: '',
      prevLabel: '',
    };
  }, [periodMode, selectedMonth, customStart, customEnd, todayStr]);

  // Appointment lookup map
  const appointmentMap = useMemo(() => {
    const map = new Map<string, Appointment>();
    appointments.forEach(a => map.set(a.id, a));
    return map;
  }, [appointments]);

  // Map appointmentId -> repasses linked to it
  const repassesByAppointmentId = useMemo(() => {
    const map = new Map<string, FinancialRepass[]>();
    repasses.forEach(rep => {
      (rep.linkedAppointmentIds || []).forEach(aptId => {
        const existing = map.get(aptId) || [];
        existing.push(rep);
        map.set(aptId, existing);
      });
    });
    return map;
  }, [repasses]);

  // Scope visible appointments by role/doctorFilter (excluding cancelled)
  const roleScopedAppointments = useMemo(() => {
    return appointments.filter(a => {
      if (a.status === 'cancelled') return false;
      if (user?.role === UserRole.DOCTOR && a.doctor_id !== user.id) return false;
      if (doctorFilter !== 'all' && a.doctor_id !== doctorFilter) return false;
      return true;
    });
  }, [appointments, user?.role, user?.id, doctorFilter]);

  // Unpaid consultation analysis across clinic/doctor (deterministic, NO AI)
  const unpaidSummary = useMemo(() => {
    return analyzeUnpaidAppointments(roleScopedAppointments, pricingRules);
  }, [roleScopedAppointments, pricingRules]);

  // Period-filtered consultations
  const periodAppointments = useMemo(() => {
    return roleScopedAppointments
      .filter(a => {
        const aptDate = (a.date || '').split('T')[0];
        if (periodRange.start && aptDate < periodRange.start) return false;
        if (periodRange.end && aptDate > periodRange.end) return false;
        if (planFilter !== 'all' && (a.plan || 'particular').toLowerCase() !== planFilter.toLowerCase()) return false;
        if (statusFilter !== 'all' && a.status !== statusFilter) return false;
        return true;
      })
      .sort((a, b) => `${b.date} ${b.start_time}`.localeCompare(`${a.date} ${a.start_time}`));
  }, [roleScopedAppointments, periodRange, planFilter, statusFilter]);

  // Helper: compute how much of a repass applies to the active doctorFilter & planFilter
  const getRepassEffectiveAmount = (rep: FinancialRepass, targetPlan?: string): number => {
    const linked = (rep.linkedAppointmentIds || [])
      .map(id => appointmentMap.get(id))
      .filter((a): a is Appointment => Boolean(a && a.status !== 'cancelled'));

    if (linked.length === 0) {
      if (doctorFilter !== 'all') return 0; // Cannot attribute unlinked repass to a single doctor
      const repPlan = (rep.plan || 'particular').toLowerCase();
      if (targetPlan && repPlan !== targetPlan.toLowerCase()) return 0;
      if (!targetPlan && planFilter !== 'all' && repPlan !== planFilter.toLowerCase()) return 0;
      return Number(rep.amount) || 0;
    }

    const totalLinkedPrice = linked.reduce((s, a) => s + (Number(a.price) || 0), 0);
    let shareRatio = 0;

    linked.forEach(apt => {
      const aptPlan = (apt.plan || 'particular').toLowerCase();
      const matchesDoctor = doctorFilter === 'all' || apt.doctor_id === doctorFilter;
      const matchesTarget = targetPlan
        ? aptPlan === targetPlan.toLowerCase()
        : planFilter === 'all' || aptPlan === planFilter.toLowerCase();

      if (matchesDoctor && matchesTarget) {
        if (totalLinkedPrice > 0) {
          shareRatio += (Number(apt.price) || 0) / totalLinkedPrice;
        } else {
          shareRatio += 1 / linked.length;
        }
      }
    });

    return (Number(rep.amount) || 0) * shareRatio;
  };

  // Period-filtered repasses
  const periodRepasses = useMemo(() => {
    return repasses
      .filter(rep => {
        const repDate = (rep.date || '').split('T')[0];
        if (periodRange.start && repDate < periodRange.start) return false;
        if (periodRange.end && repDate > periodRange.end) return false;
        if (planFilter !== 'all') {
          const matchesPlanDirect = (rep.plan || '').toLowerCase() === planFilter.toLowerCase();
          const matchesLinkedPlan = (rep.linkedAppointmentIds || []).some(id => {
            const apt = appointmentMap.get(id);
            return apt && (apt.plan || 'particular').toLowerCase() === planFilter.toLowerCase();
          });
          if (!matchesPlanDirect && !matchesLinkedPlan) return false;
        }
        if (doctorFilter !== 'all') {
          const hasDocLinked = (rep.linkedAppointmentIds || []).some(id => {
            const apt = appointmentMap.get(id);
            return apt && apt.doctor_id === doctorFilter;
          });
          if (!hasDocLinked) return false;
        }
        return true;
      })
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [repasses, periodRange, planFilter, doctorFilter, appointmentMap]);

  // Core KPIs for selected period
  const kpis = useMemo(() => {
    const predictedTotal = periodAppointments.reduce((sum, a) => sum + (Number(a.price) || 0), 0);
    const paidAppointments = periodAppointments.filter(a => a.status === 'completed');
    const pendingAppointments = periodAppointments.filter(a => a.status === 'scheduled');
    const paidTotal = paidAppointments.reduce((sum, a) => sum + (Number(a.price) || 0), 0);
    const pendingTotal = pendingAppointments.reduce((sum, a) => sum + (Number(a.price) || 0), 0);

    const repassedTotal = periodRepasses.reduce((sum, r) => sum + getRepassEffectiveAmount(r), 0);
    const repassRate = predictedTotal > 0 ? (repassedTotal / predictedTotal) * 100 : 0;
    const differenceVsPredicted = predictedTotal - repassedTotal;

    // Previous period comparison
    let prevPredicted = 0;
    let prevRepassed = 0;
    if (periodRange.prevStart && periodRange.prevEnd) {
      const prevApts = roleScopedAppointments.filter(a => {
        const d = (a.date || '').split('T')[0];
        if (d < periodRange.prevStart || d > periodRange.prevEnd) return false;
        if (planFilter !== 'all' && (a.plan || 'particular').toLowerCase() !== planFilter.toLowerCase()) return false;
        if (statusFilter !== 'all' && a.status !== statusFilter) return false;
        return true;
      });
      prevPredicted = prevApts.reduce((sum, a) => sum + (Number(a.price) || 0), 0);

      const prevReps = repasses.filter(r => {
        const d = (r.date || '').split('T')[0];
        return d >= periodRange.prevStart && d <= periodRange.prevEnd;
      });
      prevRepassed = prevReps.reduce((sum, r) => sum + getRepassEffectiveAmount(r), 0);
    }

    const predictedGrowthPct =
      prevPredicted > 0 ? ((predictedTotal - prevPredicted) / prevPredicted) * 100 : null;
    const repassedGrowthPct =
      prevRepassed > 0 ? ((repassedTotal - prevRepassed) / prevRepassed) * 100 : null;

    return {
      totalCount: periodAppointments.length,
      paidCount: paidAppointments.length,
      pendingCount: pendingAppointments.length,
      predictedTotal,
      paidTotal,
      pendingTotal,
      repassedTotal,
      repassRate,
      differenceVsPredicted,
      prevPredicted,
      prevRepassed,
      predictedGrowthPct,
      repassedGrowthPct,
      avgTicket: periodAppointments.length > 0 ? predictedTotal / periodAppointments.length : 0,
    };
  }, [periodAppointments, periodRepasses, roleScopedAppointments, repasses, periodRange, planFilter, statusFilter, doctorFilter]);

  // Correlation breakdown by Plan (Consultations × Expected × Paid × Repassed)
  const planCorrelation = useMemo(() => {
    const planKeysSet = new Set<string>();
    pricingRules.forEach(r => planKeysSet.add(r.key.toLowerCase()));
    periodAppointments.forEach(a => planKeysSet.add((a.plan || 'particular').toLowerCase()));
    periodRepasses.forEach(r => {
      if (r.plan && r.plan !== 'todos') planKeysSet.add(r.plan.toLowerCase());
    });

    const rows = Array.from(planKeysSet).map(key => {
      const rule = pricingRules.find(r => r.key.toLowerCase() === key);
      const apts = periodAppointments.filter(a => (a.plan || 'particular').toLowerCase() === key);
      const paidCount = apts.filter(a => a.status === 'completed').length;
      const pendingCount = apts.filter(a => a.status === 'scheduled').length;
      const predicted = apts.reduce((s, a) => s + (Number(a.price) || 0), 0);
      const paidValue = apts
        .filter(a => a.status === 'completed')
        .reduce((s, a) => s + (Number(a.price) || 0), 0);
      const repassed = periodRepasses.reduce((s, r) => s + getRepassEffectiveAmount(r, key), 0);
      const diff = predicted - repassed;
      const pct = predicted > 0 ? (repassed / predicted) * 100 : 0;

      return {
        key,
        label: rule?.label || getPlanLabel(key, pricingRules),
        expectedRepassPercent: rule?.expectedRepassPercent ?? 100,
        count: apts.length,
        paidCount,
        pendingCount,
        predicted,
        paidValue,
        repassed,
        diff,
        pct,
      };
    });

    // Also capture repasses with plan === 'todos' and no linked appointments if any exist
    const unattributedTodos = periodRepasses.reduce((s, r) => {
      if (r.plan === 'todos' && (!r.linkedAppointmentIds || r.linkedAppointmentIds.length === 0) && doctorFilter === 'all') {
        return s + (Number(r.amount) || 0);
      }
      return s;
    }, 0);

    if (unattributedTodos > 0) {
      rows.push({
        key: 'todos',
        label: 'Repasses Gerais (Sem plano)',
        expectedRepassPercent: 100,
        count: 0,
        paidCount: 0,
        pendingCount: 0,
        predicted: 0,
        paidValue: 0,
        repassed: unattributedTodos,
        diff: -unattributedTodos,
        pct: 100,
      });
    }

    return rows
      .filter(r => r.count > 0 || r.repassed > 0)
      .sort((a, b) => b.predicted - a.predicted || b.repassed - a.repassed);
  }, [pricingRules, periodAppointments, periodRepasses, doctorFilter]);

  // Doctor breakdown for Overview tab
  const doctorCorrelation = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number; paidCount: number; predicted: number; paid: number; repassed: number }>();

    periodAppointments.forEach(a => {
      const id = a.doctor_id || 'unknown';
      const name = a.doctor?.name || doctors.find(d => d.id === id)?.name || 'Médico';
      const curr = map.get(id) || { id, name, count: 0, paidCount: 0, predicted: 0, paid: 0, repassed: 0 };
      const price = Number(a.price) || 0;
      curr.count += 1;
      curr.predicted += price;
      if (a.status === 'completed') {
        curr.paidCount += 1;
        curr.paid += price;
      }
      map.set(id, curr);
    });

    // Attribute repasses linked to appointments per doctor
    periodRepasses.forEach(rep => {
      const linked = (rep.linkedAppointmentIds || [])
        .map(id => appointmentMap.get(id))
        .filter((a): a is Appointment => Boolean(a && a.status !== 'cancelled'));
      if (linked.length === 0) return;

      const totalLinked = linked.reduce((s, a) => s + (Number(a.price) || 0), 0);
      linked.forEach(apt => {
        if (planFilter !== 'all' && (apt.plan || 'particular').toLowerCase() !== planFilter.toLowerCase()) return;
        const share = totalLinked > 0 ? (Number(apt.price) || 0) / totalLinked : 1 / linked.length;
        const docId = apt.doctor_id || 'unknown';
        const curr = map.get(docId) || {
          id: docId,
          name: apt.doctor?.name || doctors.find(d => d.id === docId)?.name || 'Médico',
          count: 0,
          paidCount: 0,
          predicted: 0,
          paid: 0,
          repassed: 0,
        };
        curr.repassed += (Number(rep.amount) || 0) * share;
        map.set(docId, curr);
      });
    });

    return Array.from(map.values()).sort((a, b) => b.predicted - a.predicted);
  }, [periodAppointments, periodRepasses, doctors, appointmentMap, planFilter]);

  // 6-month trend for earnings feedback chart
  const sixMonthTrend = useMemo(() => {
    const anchorYM = periodMode === 'month' ? selectedMonth : currentMonthStr;
    const months: { ym: string; shortLabel: string; predicted: number; repassed: number }[] = [];
    const shortNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

    for (let i = -5; i <= 0; i++) {
      const ym = shiftMonth(anchorYM, i);
      const { start, end } = getMonthBounds(ym);
      const [, mStr] = ym.split('-');
      const shortLabel = `${shortNames[Number(mStr) - 1]}/${ym.slice(2, 4)}`;

      const mApts = roleScopedAppointments.filter(a => {
        const d = (a.date || '').split('T')[0];
        if (d < start || d > end) return false;
        if (planFilter !== 'all' && (a.plan || 'particular').toLowerCase() !== planFilter.toLowerCase()) return false;
        return true;
      });
      const predicted = mApts.reduce((s, a) => s + (Number(a.price) || 0), 0);

      const mReps = repasses.filter(r => {
        const d = (r.date || '').split('T')[0];
        return d >= start && d <= end;
      });
      const repassed = mReps.reduce((s, r) => s + getRepassEffectiveAmount(r), 0);

      months.push({ ym, shortLabel, predicted, repassed });
    }
    return months;
  }, [periodMode, selectedMonth, currentMonthStr, roleScopedAppointments, repasses, planFilter, doctorFilter]);

  const maxTrendValue = useMemo(() => {
    return Math.max(100, ...sixMonthTrend.map(m => Math.max(m.predicted, m.repassed)));
  }, [sixMonthTrend]);

  // Overdue IDs set for quick lookups
  const overdueIdSet = useMemo(() => {
    return new Set(unpaidSummary.overdueAppointments.map(a => a.id));
  }, [unpaidSummary]);

  // Consultations tab filtered list
  const visibleConsultations = useMemo(() => {
    const baseList =
      consultQuickFilter === 'overdue'
        ? unpaidSummary.overdueAppointments.filter(a =>
            planFilter === 'all' ? true : (a.plan || 'particular').toLowerCase() === planFilter.toLowerCase()
          )
        : periodAppointments;

    const q = consultSearch.trim().toLowerCase();
    return baseList.filter(a => {
      if (consultQuickFilter === 'unlinked' && (repassesByAppointmentId.get(a.id)?.length || 0) > 0) {
        return false;
      }
      if (consultQuickFilter === 'paid' && a.status !== 'completed') return false;
      if (consultQuickFilter === 'pending' && a.status !== 'scheduled') return false;

      if (q) {
        const pat = (a.patient?.name || '').toLowerCase();
        const doc = (a.doctor?.name || '').toLowerCase();
        const plan = getPlanLabel(a.plan, pricingRules).toLowerCase();
        if (!pat.includes(q) && !doc.includes(q) && !plan.includes(q)) return false;
      }
      return true;
    });
  }, [
    consultQuickFilter,
    unpaidSummary.overdueAppointments,
    periodAppointments,
    planFilter,
    repassesByAppointmentId,
    consultSearch,
    pricingRules,
  ]);

  // ---------------- ACTIONS ----------------

  const handleTogglePaid = async (apt: Appointment) => {
    const newStatus = apt.status === 'completed' ? 'scheduled' : 'completed';
    setAppointments(prev => prev.map(a => (a.id === apt.id ? { ...a, status: newStatus } : a)));

    try {
      const { error } = await api.updateAppointment(apt.id, { status: newStatus });
      if (error) throw error;
      if (user?.id) {
        await syncUnpaidConsultationsNotification(user.id, user.role);
        window.dispatchEvent(new Event('genesis-financial-updated'));
      }
    } catch {
      setAppointments(prev => prev.map(a => (a.id === apt.id ? { ...a, status: apt.status } : a)));
      dialog.alert('Erro', 'Não foi possível atualizar a situação do pagamento.');
    }
  };

  const handleCancelUnpaid = async (apt: Appointment) => {
    const ok = await dialog.confirm(
      'Marcar como Cancelada / Faltou?',
      `A consulta de ${apt.patient?.name || 'Paciente'} em ${formatSafeDateBR(apt.date)} será marcada como cancelada e sairá dos alertas de cobrança pendente.`,
      'confirm'
    );
    if (!ok) return;

    const prevStatus = apt.status;
    setAppointments(prev => prev.map(a => (a.id === apt.id ? { ...a, status: 'cancelled' } : a)));
    try {
      const { error } = await api.updateAppointment(apt.id, { status: 'cancelled' });
      if (error) throw error;
      if (user?.id) {
        await syncUnpaidConsultationsNotification(user.id, user.role);
        window.dispatchEvent(new Event('genesis-financial-updated'));
      }
    } catch {
      setAppointments(prev => prev.map(a => (a.id === apt.id ? { ...a, status: prevStatus } : a)));
      dialog.alert('Erro', 'Não foi possível cancelar a consulta.');
    }
  };

  const handleSaveInlinePrice = async (apt: Appointment, explicitValue?: number) => {
    const parsed =
      explicitValue !== undefined
        ? explicitValue
        : parseFloat(editingPriceValue.replace(',', '.'));
    if (isNaN(parsed) || parsed < 0) {
      dialog.alert('Valor inválido', 'Informe um valor numérico igual ou maior que zero.');
      return;
    }

    const prevPrice = apt.price;
    setAppointments(prev => prev.map(a => (a.id === apt.id ? { ...a, price: parsed } : a)));
    setEditingPriceId(null);

    try {
      const { error } = await api.updateAppointment(apt.id, { price: parsed });
      if (error) throw error;
      if (user?.id) {
        await syncUnpaidConsultationsNotification(user.id, user.role);
        window.dispatchEvent(new Event('genesis-financial-updated'));
      }
    } catch {
      setAppointments(prev => prev.map(a => (a.id === apt.id ? { ...a, price: prevPrice } : a)));
      dialog.alert('Erro', 'Não foi possível salvar o novo valor da consulta.');
    }
  };

  const handleBatchApplyDefaultPrices = async () => {
    const targets = unpaidSummary.missingPriceAppointments;
    if (targets.length === 0) {
      dialog.alert('Tudo preenchido', 'Não há consultas vencidas com valor R$ 0,00 pendentes.');
      return;
    }

    const ok = await dialog.confirm(
      'Preencher Valores Padrão?',
      `Foram encontradas ${targets.length} consultas sem valor definido (R$ 0,00). Deseja aplicar automaticamente os valores da tabela padrão conforme o plano e tipo de cada consulta?`
    );
    if (!ok) return;

    setApplyingBatchDefaults(true);
    try {
      const updates: { id: string; price: number }[] = targets.map(a => ({
        id: a.id,
        price: getDefaultPriceForAppointment(a.plan, a.type, pricingRules),
      }));

      await Promise.all(
        updates.map(u => api.updateAppointment(u.id, { price: u.price }))
      );

      const priceMap = new Map(updates.map(u => [u.id, u.price]));
      setAppointments(prev =>
        prev.map(a => (priceMap.has(a.id) ? { ...a, price: priceMap.get(a.id)! } : a))
      );

      if (user?.id) {
        await syncUnpaidConsultationsNotification(user.id, user.role);
        window.dispatchEvent(new Event('genesis-financial-updated'));
      }
      await dialog.alert('Valores preenchidos', `${updates.length} consultas foram atualizadas com o valor padrão.`);
    } catch {
      dialog.alert('Erro', 'Ocorreu um erro ao atualizar os valores em lote.');
    } finally {
      setApplyingBatchDefaults(false);
    }
  };

  // ---------------- REPASS MODAL HANDLERS ----------------

  const openNewRepassModal = (preselectApt?: Appointment) => {
    setEditingRepassId(null);
    setRepassDate(todayStr);
    const defaultPlan = preselectApt?.plan || (planFilter !== 'all' ? planFilter : 'unimed');
    setRepassPlan(defaultPlan);
    const planLabel = defaultPlan === 'todos' ? 'Geral' : getPlanLabel(defaultPlan, pricingRules);
    setRepassDesc(`Repasse ${planLabel}`);
    setRepassMethod('Transferência Bancária');
    setRepassAmount(preselectApt ? String(Number(preselectApt.price || 0).toFixed(2)) : '');
    setRepassNotes('');
    setRepassLinkedIds(preselectApt ? [preselectApt.id] : []);
    setRepassMarkAsPaid(true);
    setRepassSearch('');
    setRepassShowAlreadyLinked(false);
    setIsRepassModalOpen(true);
  };

  const openEditRepassModal = (rep: FinancialRepass) => {
    setEditingRepassId(rep.id);
    setRepassDate((rep.date || todayStr).split('T')[0]);
    setRepassPlan(rep.plan || 'todos');
    setRepassDesc(rep.description || '');
    setRepassMethod(rep.paymentMethod || 'Transferência Bancária');
    setRepassAmount(String(Number(rep.amount || 0).toFixed(2)));
    setRepassNotes(rep.notes || '');
    setRepassLinkedIds(rep.linkedAppointmentIds || []);
    setRepassMarkAsPaid(false);
    setRepassSearch('');
    setRepassShowAlreadyLinked(true);
    setIsRepassModalOpen(true);
  };

  // Candidate appointments inside the Repass Modal
  const repassCandidateAppointments = useMemo(() => {
    const q = repassSearch.trim().toLowerCase();
    return roleScopedAppointments
      .filter(a => {
        const isSelected = repassLinkedIds.includes(a.id);
        if (isSelected) return true; // Always show already-selected ones
        if (repassPlan !== 'todos' && (a.plan || 'particular').toLowerCase() !== repassPlan.toLowerCase()) {
          return false;
        }
        const existingLinks = repassesByAppointmentId.get(a.id) || [];
        const linkedElsewhere = existingLinks.some(r => r.id !== editingRepassId);
        if (!repassShowAlreadyLinked && linkedElsewhere) return false;
        if (q) {
          const pat = (a.patient?.name || '').toLowerCase();
          const doc = (a.doctor?.name || '').toLowerCase();
          const dt = formatSafeDateBR(a.date).toLowerCase();
          if (!pat.includes(q) && !doc.includes(q) && !dt.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => `${b.date} ${b.start_time}`.localeCompare(`${a.date} ${a.start_time}`));
  }, [
    roleScopedAppointments,
    repassPlan,
    repassLinkedIds,
    repassesByAppointmentId,
    editingRepassId,
    repassShowAlreadyLinked,
    repassSearch,
  ]);

  const repassSelectedSum = useMemo(() => {
    return repassLinkedIds.reduce((sum, id) => {
      const apt = appointmentMap.get(id);
      return sum + (Number(apt?.price) || 0);
    }, 0);
  }, [repassLinkedIds, appointmentMap]);

  const toggleRepassAppointment = (id: string) => {
    setRepassLinkedIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    );
  };

  const handleSelectAllVisibleForRepass = () => {
    const visibleIds = repassCandidateAppointments.map(a => a.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every(id => repassLinkedIds.includes(id));
    if (allSelected) {
      setRepassLinkedIds(prev => prev.filter(id => !visibleIds.includes(id)));
    } else {
      setRepassLinkedIds(prev => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const handleSaveRepass = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = parseFloat(repassAmount.replace(',', '.'));
    if (isNaN(numericAmount) || numericAmount <= 0) {
      dialog.alert('Informe o valor', 'Digite um valor de repasse maior que R$ 0,00.');
      return;
    }

    const finalDesc =
      repassDesc.trim() ||
      `Repasse ${repassPlan === 'todos' ? 'Geral' : getPlanLabel(repassPlan, pricingRules)} (${formatSafeDateBR(repassDate)})`;

    setSavingRepass(true);
    try {
      const entry: FinancialRepass = {
        id: editingRepassId || `rep-${Date.now()}`,
        date: repassDate,
        plan: repassPlan,
        description: finalDesc,
        paymentMethod: repassMethod,
        amount: numericAmount,
        linkedAppointmentIds: repassLinkedIds,
        notes: repassNotes.trim(),
        createdBy: user?.name || '',
        createdAt: new Date().toISOString(),
      };

      const saved = await saveRepassToSupabase(user?.id, entry);

      // Optionally mark linked appointments as paid
      if (repassMarkAsPaid && repassLinkedIds.length > 0) {
        const toMark = repassLinkedIds.filter(id => {
          const apt = appointmentMap.get(id);
          return apt && apt.status === 'scheduled';
        });
        if (toMark.length > 0) {
          await Promise.all(toMark.map(id => api.updateAppointment(id, { status: 'completed' })));
          const markedSet = new Set(toMark);
          setAppointments(prev =>
            prev.map(a => (markedSet.has(a.id) ? { ...a, status: 'completed' } : a))
          );
        }
      }

      setRepasses(prev => {
        const idx = prev.findIndex(r => r.id === editingRepassId || r.id === saved.id);
        if (idx >= 0) return prev.map((r, i) => (i === idx ? saved : r));
        return [saved, ...prev];
      });

      if (user?.id) {
        await syncUnpaidConsultationsNotification(user.id, user.role);
        window.dispatchEvent(new Event('genesis-financial-updated'));
      }

      setIsRepassModalOpen(false);
    } catch {
      dialog.alert('Erro', 'Não foi possível salvar o repasse.');
    } finally {
      setSavingRepass(false);
    }
  };

  const handleDeleteRepass = async (rep: FinancialRepass) => {
    const ok = await dialog.confirm(
      'Excluir Repasse?',
      `Deseja remover "${rep.description}" (${formatCurrencyBRL(rep.amount)})? As consultas vinculadas não serão apagadas, apenas desvinculadas.`,
      'danger'
    );
    if (!ok) return;

    try {
      await deleteRepassFromSupabase(rep.id);
      setRepasses(prev => prev.filter(r => r.id !== rep.id));
    } catch {
      dialog.alert('Erro', 'Não foi possível excluir o repasse.');
    }
  };

  // ---------------- PRICING CONFIG HANDLERS ----------------

  const handleUpdateDraftRule = (
    id: string,
    field: keyof PlanPricingRule,
    rawValue: string
  ) => {
    setDraftRules(prev =>
      prev.map(r => {
        if (r.id !== id) return r;
        if (field === 'label') {
          return { ...r, label: rawValue };
        }
        const num = Math.max(0, Number(rawValue.replace(',', '.')) || 0);
        return { ...r, [field]: field === 'expectedRepassPercent' ? Math.min(100, num) : num };
      })
    );
  };

  const handleAddDraftPlan = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newPlanLabel.trim();
    if (!label) {
      dialog.alert('Nome obrigatório', 'Informe o nome do plano ou convênio.');
      return;
    }
    const key = slugifyPlanKey(label);
    if (draftRules.some(r => r.key.toLowerCase() === key)) {
      dialog.alert('Plano já existe', 'Já existe um plano cadastrado com esse nome.');
      return;
    }

    const newRule: PlanPricingRule = {
      id: `plan-${key}-${Date.now()}`,
      key,
      label,
      firstPrice: Math.max(0, Number(newPlanFirst.replace(',', '.')) || 0),
      returnPrice: Math.max(0, Number(newPlanReturn.replace(',', '.')) || 0),
      continuityPrice: Math.max(0, Number(newPlanCont.replace(',', '.')) || 0),
      expectedRepassPercent: Math.min(100, Math.max(0, Number(newPlanPercent.replace(',', '.')) || 100)),
    };

    setDraftRules(prev => [...prev, newRule]);
    setNewPlanLabel('');
    setNewPlanFirst('200');
    setNewPlanReturn('0');
    setNewPlanCont('120');
    setNewPlanPercent('85');
  };

  const handleRemoveDraftPlan = (id: string) => {
    if (draftRules.length <= 1) {
      dialog.alert('Atenção', 'Mantenha pelo menos um plano configurado.');
      return;
    }
    setDraftRules(prev => prev.filter(r => r.id !== id));
  };

  const handleSavePricingRules = async () => {
    setSavingPricing(true);
    try {
      const saved = await savePricingRulesToSupabase(user?.id, draftRules);
      setPricingRules(saved);
      window.dispatchEvent(new Event('genesis-financial-updated'));
      await dialog.alert(
        'Tabela salva',
        'Os valores padrão de planos e consultas foram salvos e sincronizados para toda a clínica.'
      );
    } catch {
      dialog.alert('Erro', 'Não foi possível salvar a tabela de valores.');
    } finally {
      setSavingPricing(false);
    }
  };

  const handleResetDefaultPricing = async () => {
    const ok = await dialog.confirm(
      'Restaurar Valores Iniciais?',
      'Isso substituirá a tabela em edição pelos valores iniciais sugeridos (Particular, Unimed, Cartão São Gabriel, Select, Outro). Clique em "Salvar Tabela" depois para confirmar no banco.'
    );
    if (!ok) return;
    setDraftRules(DEFAULT_PLAN_PRICING_RULES.map(r => ({ ...r })));
  };

  // ---------------- PRINT REPORT ----------------

  const handlePrintReport = () => {
    const printWindow = window.open('', '_blank', 'width=980,height=720');
    if (!printWindow) {
      dialog.alert('Bloqueio', 'Permita popups no navegador para imprimir o extrato.');
      return;
    }

    const reportDate = new Date().toLocaleDateString('pt-BR');
    const docLabel =
      doctorFilter === 'all'
        ? 'Todos os Médicos'
        : `Dr(a). ${doctors.find(d => d.id === doctorFilter)?.name || 'Médico'}`;
    const planText =
      planFilter === 'all' ? 'Todos os Planos' : getPlanLabel(planFilter, pricingRules);

    const planRowsHtml = planCorrelation
      .map(
        p => `
      <tr>
        <td style="padding: 7px 8px; border-bottom: 1px solid #e2e8f0; font-weight: 600;">${p.label}</td>
        <td style="padding: 7px 8px; border-bottom: 1px solid #e2e8f0; text-align: center;">${p.count} (${p.paidCount} pagas)</td>
        <td style="padding: 7px 8px; border-bottom: 1px solid #e2e8f0; text-align: right;">${formatCurrencyBRL(p.predicted)}</td>
        <td style="padding: 7px 8px; border-bottom: 1px solid #e2e8f0; text-align: right; color: #047857; font-weight: 700;">${formatCurrencyBRL(p.repassed)}</td>
        <td style="padding: 7px 8px; border-bottom: 1px solid #e2e8f0; text-align: right;">${p.pct.toFixed(1)}%</td>
      </tr>
    `
      )
      .join('');

    const repassRowsHtml = periodRepasses
      .map(
        r => `
      <tr>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0;">${formatSafeDateBR(r.date)}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0;">${r.description}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0;">${r.plan === 'todos' ? 'Vários' : getPlanLabel(r.plan, pricingRules)}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0; text-align: center;">${(r.linkedAppointmentIds || []).length}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: 700; color: #047857;">${formatCurrencyBRL(getRepassEffectiveAmount(r))}</td>
      </tr>
    `
      )
      .join('');

    const consultRowsHtml = periodAppointments
      .map(
        item => `
      <tr>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0;">${formatSafeDateBR(item.date)} ${item.start_time || ''}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0;">${item.patient?.name || 'N/A'}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0;">Dr. ${item.doctor?.name || 'N/A'}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0;">${getPlanLabel(item.plan, pricingRules)}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0;">${item.status === 'completed' ? 'Pago' : 'Pendente'}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: 600;">${formatCurrencyBRL(Number(item.price) || 0)}</td>
      </tr>
    `
      )
      .join('');

    const html = `
      <!DOCTYPE html>
      <html lang="pt-BR">
      <head>
        <title>Extrato Financeiro - Genesis</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 28px; color: #0f172a; font-size: 12px; }
          .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 20px; }
          h1 { margin: 0; font-size: 20px; text-transform: uppercase; }
          h2 { font-size: 13px; text-transform: uppercase; margin: 22px 0 8px 0; color: #334155; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; }
          .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
          .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #f8fafc; }
          .kpi-label { font-size: 10px; text-transform: uppercase; color: #475569; margin-bottom: 4px; }
          .kpi-val { font-size: 16px; font-weight: 700; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 12px; }
          th { text-align: left; background: #f1f5f9; padding: 7px 8px; border-bottom: 1px solid #cbd5e1; font-size: 10px; text-transform: uppercase; color: #475569; }
        </style>
      </head>
      <body>
        <div class="header">
          <div style="display:flex; align-items:center; gap: 12px;">
            <img src="${getCachedLogoUrl()}" onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='${getAbsoluteLocalLogoUrl()}';}else if(this.dataset.fb==='1'){this.dataset.fb='2';this.src='${REMOTE_LOGO_URL}';}else{this.style.display='none';}" style="height: 36px;" />
            <div>
              <h1>Extrato Financeiro</h1>
              <p style="margin: 3px 0 0 0; color: #64748b;">Correlação de Consultas, Convênios e Repasses</p>
            </div>
          </div>
          <div style="text-align: right; font-size: 11px; color: #334155;">
            <div>Emitido em: <b>${reportDate}</b></div>
            <div>Período: <b>${periodRange.label}</b></div>
            <div>Filtro: <b>${docLabel} · ${planText}</b></div>
          </div>
        </div>

        <div class="kpis">
          <div class="kpi"><div class="kpi-label">Previsto (${kpis.totalCount} consultas)</div><div class="kpi-val">${formatCurrencyBRL(kpis.predictedTotal)}</div></div>
          <div class="kpi"><div class="kpi-label">Consultas Pagas (${kpis.paidCount})</div><div class="kpi-val">${formatCurrencyBRL(kpis.paidTotal)}</div></div>
          <div class="kpi"><div class="kpi-label">Realmente Repassado</div><div class="kpi-val" style="color:#047857;">${formatCurrencyBRL(kpis.repassedTotal)}</div></div>
          <div class="kpi"><div class="kpi-label">Pendente (${kpis.pendingCount})</div><div class="kpi-val" style="color:#b45309;">${formatCurrencyBRL(kpis.pendingTotal)}</div></div>
        </div>

        <h2>Correlação por Plano / Convênio</h2>
        <table>
          <thead>
            <tr>
              <th>Plano</th>
              <th style="text-align:center;">Consultas</th>
              <th style="text-align:right;">Previsto</th>
              <th style="text-align:right;">Repassado</th>
              <th style="text-align:right;">% Repasse</th>
            </tr>
          </thead>
          <tbody>${planRowsHtml || '<tr><td colspan="5" style="padding:10px;text-align:center;color:#64748b;">Sem movimentação no período.</td></tr>'}</tbody>
        </table>

        <h2>Repasses Registrados no Período (${periodRepasses.length})</h2>
        <table>
          <thead>
            <tr>
              <th>Data</th>
              <th>Descrição</th>
              <th>Plano</th>
              <th style="text-align:center;">Vínculos</th>
              <th style="text-align:right;">Valor Repassado</th>
            </tr>
          </thead>
          <tbody>${repassRowsHtml || '<tr><td colspan="5" style="padding:10px;text-align:center;color:#64748b;">Nenhum repasse registrado neste período.</td></tr>'}</tbody>
        </table>

        <h2>Consultas do Período (${periodAppointments.length})</h2>
        <table>
          <thead>
            <tr>
              <th>Data</th>
              <th>Paciente</th>
              <th>Médico</th>
              <th>Plano</th>
              <th>Situação</th>
              <th style="text-align:right;">Valor</th>
            </tr>
          </thead>
          <tbody>${consultRowsHtml || '<tr><td colspan="6" style="padding:10px;text-align:center;color:#64748b;">Nenhuma consulta neste período.</td></tr>'}</tbody>
        </table>

        <script>
          (function() {
            var printed = false;
            function triggerPrint() {
              if (printed) return;
              printed = true;
              try { window.focus(); } catch (e) {}
              try { window.print(); } catch (e) {}
            }
            if (document.readyState === 'complete') {
              setTimeout(triggerPrint, 250);
            } else {
              window.addEventListener('load', function() { setTimeout(triggerPrint, 250); });
              setTimeout(triggerPrint, 1200);
            }
          })();
        </script>
      </body>
      </html>
    `;

    printWindow.document.write(html);
    printWindow.document.close();
  };

  // Top plan for feedback panel
  const topPlan = planCorrelation.length > 0 ? planCorrelation[0] : null;
  const hasAnyMissingPrice = unpaidSummary.missingPriceAppointments.length > 0;
  const hasOverdueUnpaid = unpaidSummary.overdueAppointments.length > 0;

  // Plan options union (pricing rules + any legacy keys in appointments)
  const allPlanOptions = useMemo(() => {
    const seen = new Map<string, string>();
    pricingRules.forEach(r => seen.set(r.key.toLowerCase(), r.label));
    appointments.forEach(a => {
      const k = (a.plan || 'particular').toLowerCase();
      if (!seen.has(k)) seen.set(k, getPlanLabel(k, pricingRules));
    });
    return Array.from(seen.entries()).map(([key, label]) => ({ key, label }));
  }, [pricingRules, appointments]);

  if (loading) {
    return (
      <div className="space-y-6 pb-10">
        <div className="h-16 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-12">
      {/* Top Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 tracking-tight">
            Financeiro da Clínica
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Acompanhe consultas, dê baixa em pagamentos, registre repasses de convênios e ajuste os valores padrão.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => loadAllData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
            title="Atualizar dados e verificar pendências"
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            Atualizar
          </button>

          <button
            type="button"
            onClick={handlePrintReport}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
          >
            <Printer size={14} />
            Imprimir Extrato
          </button>

          <button
            type="button"
            onClick={() => openNewRepassModal()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 shadow-sm transition-colors"
          >
            <Plus size={15} />
            Registrar Repasse
          </button>
        </div>
      </div>

      {/* Deterministic Unpaid Consultation Alert Banner (NO AI) */}
      {(hasOverdueUnpaid || hasAnyMissingPrice) && (
        <div className="space-y-2.5">
          {hasOverdueUnpaid && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-amber-100 text-amber-800 shrink-0 mt-0.5">
                  <AlertTriangle size={18} />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    <span className="tabular-nums">{unpaidSummary.overdueAppointments.length}</span>{' '}
                    {unpaidSummary.overdueAppointments.length === 1
                      ? 'consulta vencida ou realizada ainda não foi marcada como paga'
                      : 'consultas vencidas ou realizadas ainda não foram marcadas como pagas'}{' '}
                    <span className="font-mono tabular-nums text-amber-900">
                      ({formatCurrencyBRL(unpaidSummary.totalUnpaidValue)})
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                    {unpaidSummary.severeOverdue.length > 0 && (
                      <span>Atrasadas +7 dias: <strong>{unpaidSummary.severeOverdue.length}</strong> · </span>
                    )}
                    {unpaidSummary.recentOverdue.length > 0 && (
                      <span>1 a 7 dias: <strong>{unpaidSummary.recentOverdue.length}</strong> · </span>
                    )}
                    {unpaidSummary.todayDue.length > 0 && (
                      <span>Horário de hoje já passou: <strong>{unpaidSummary.todayDue.length}</strong> · </span>
                    )}
                    Verificação automática do sistema sem uso de IA.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('consultations');
                  setConsultQuickFilter('overdue');
                }}
                className="px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors self-start md:self-center"
              >
                Revisar e Dar Baixa
              </button>
            </div>
          )}

          {hasAnyMissingPrice && (
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="text-xs text-slate-700">
                <strong className="text-slate-900 tabular-nums">
                  {unpaidSummary.missingPriceAppointments.length}
                </strong>{' '}
                {unpaidSummary.missingPriceAppointments.length === 1
                  ? 'consulta realizada está com valor R$ 0,00.'
                  : 'consultas realizadas estão com valor R$ 0,00.'}{' '}
                Você pode preencher automaticamente usando a Tabela de Valores Padrão.
              </div>
              <button
                type="button"
                onClick={handleBatchApplyDefaultPrices}
                disabled={applyingBatchDefaults}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
              >
                {applyingBatchDefaults ? 'Aplicando...' : 'Preencher Valores Padrão'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Unified Period & Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        {/* Period Mode Selector */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200">
            {(
              [
                { id: 'today', label: 'Hoje' },
                { id: 'month', label: 'Mês' },
                { id: 'last30', label: '30 dias' },
                { id: 'custom', label: 'Personalizado' },
                { id: 'all', label: 'Tudo' },
              ] as { id: PeriodMode; label: string }[]
            ).map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => setPeriodMode(item.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                  periodMode === item.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {periodMode === 'month' && (
            <div className="inline-flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-1">
              <button
                type="button"
                onClick={() => setSelectedMonth(prev => shiftMonth(prev, -1))}
                className="p-1 text-slate-500 hover:text-slate-900 rounded hover:bg-white transition-colors"
                title="Mês anterior"
              >
                <ChevronLeft size={15} />
              </button>
              <input
                type="month"
                value={selectedMonth}
                onChange={e => e.target.value && setSelectedMonth(e.target.value)}
                className="bg-transparent text-xs font-semibold text-slate-800 outline-none px-1 tabular-nums"
              />
              <button
                type="button"
                onClick={() => setSelectedMonth(prev => shiftMonth(prev, 1))}
                className="p-1 text-slate-500 hover:text-slate-900 rounded hover:bg-white transition-colors"
                title="Próximo mês"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          )}

          {periodMode === 'custom' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="date"
                value={customStart}
                onChange={e => e.target.value && setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-blue-600 tabular-nums"
              />
              <span className="text-xs text-slate-400">até</span>
              <input
                type="date"
                value={customEnd}
                onChange={e => e.target.value && setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-blue-600 tabular-nums"
              />
            </div>
          )}
        </div>

        {/* Entity Filters */}
        <div className="flex flex-wrap items-center gap-2">
          {user?.role !== UserRole.DOCTOR && (
            <select
              value={doctorFilter}
              onChange={e => setDoctorFilter(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-blue-600"
            >
              <option value="all">Todos os médicos</option>
              {doctors.map(doc => (
                <option key={doc.id} value={doc.id}>
                  Dr(a). {doc.name}
                </option>
              ))}
            </select>
          )}

          <select
            value={planFilter}
            onChange={e => setPlanFilter(e.target.value)}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-blue-600"
          >
            <option value="all">Todos os planos</option>
            {allPlanOptions.map(p => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value as 'all' | 'completed' | 'scheduled')}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-blue-600"
          >
            <option value="all">Todas situações</option>
            <option value="completed">Somente pagas</option>
            <option value="scheduled">Somente pendentes</option>
          </select>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-1 overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab('overview')}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 whitespace-nowrap transition-colors ${
            activeTab === 'overview'
              ? 'border-blue-900 text-blue-900'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Resumo e Ganhos
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('consultations')}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 whitespace-nowrap inline-flex items-center gap-2 transition-colors ${
            activeTab === 'consultations'
              ? 'border-blue-900 text-blue-900'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Consultas e Cobranças
          {unpaidSummary.overdueAppointments.length > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-bold tabular-nums">
              {unpaidSummary.overdueAppointments.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('repasses')}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 whitespace-nowrap inline-flex items-center gap-2 transition-colors ${
            activeTab === 'repasses'
              ? 'border-blue-900 text-blue-900'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Repasses Recebidos
          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold tabular-nums">
            {periodRepasses.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('pricing')}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
            activeTab === 'pricing'
              ? 'border-blue-900 text-blue-900'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <SlidersHorizontal size={14} />
          Valores Padrão
        </button>
      </div>

      {/* ==================== TAB 1: OVERVIEW & EARNINGS FEEDBACK ==================== */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* 4-Card KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Previsto em Consultas</span>
                <Calendar size={15} className="text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {formatCurrencyBRL(kpis.predictedTotal)}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
                {kpis.totalCount} {kpis.totalCount === 1 ? 'consulta' : 'consultas'} · Ticket médio{' '}
                {formatCurrencyBRL(kpis.avgTicket)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Recebido / Baixas Pagas</span>
                <CheckCircle size={15} className="text-emerald-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {formatCurrencyBRL(kpis.paidTotal)}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
                {kpis.paidCount} de {kpis.totalCount} consultas pagas no período
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Realmente Repassado</span>
                <DollarSign size={15} className="text-blue-700" />
              </div>
              <div className="mt-2 text-2xl font-bold text-emerald-700 font-mono tabular-nums">
                {formatCurrencyBRL(kpis.repassedTotal)}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
                {kpis.repassRate.toFixed(1)}% do previsto · {periodRepasses.length}{' '}
                {periodRepasses.length === 1 ? 'repasse' : 'repasses'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Pendente de Pagamento</span>
                <Clock size={15} className="text-amber-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-amber-700 font-mono tabular-nums">
                {formatCurrencyBRL(kpis.pendingTotal)}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
                {kpis.pendingCount} {kpis.pendingCount === 1 ? 'consulta aguardando baixa' : 'consultas aguardando baixa'}
              </div>
            </div>
          </div>

          {/* Correlation Table: Plans × Consultations × Expected × Repassed */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Correlação por Plano / Convênio — {periodRange.label}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Compare quantas consultas foram feitas, quanto deveriam gerar e quanto já entrou em repasses. Clique em um plano para ver suas consultas.
                </p>
              </div>
              <button
                type="button"
                onClick={() => openNewRepassModal()}
                className="text-xs font-semibold text-blue-900 hover:text-blue-700 whitespace-nowrap shrink-0"
              >
                + Lançar repasse
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500 font-semibold">
                  <tr>
                    <th className="px-5 py-3">Plano / Convênio</th>
                    <th className="px-4 py-3 text-center">Consultas</th>
                    <th className="px-4 py-3 text-right">Valor Previsto</th>
                    <th className="px-4 py-3 text-right">Pago na Recepção</th>
                    <th className="px-4 py-3 text-right">Valor Repassado</th>
                    <th className="px-4 py-3 text-right">Diferença</th>
                    <th className="px-5 py-3 text-right">% Repassado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {planCorrelation.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-10 text-center text-sm text-slate-400">
                        Nenhuma consulta ou repasse encontrado para {periodRange.label}.
                      </td>
                    </tr>
                  ) : (
                    planCorrelation.map(row => (
                      <tr
                        key={row.key}
                        onClick={() => {
                          if (row.key !== 'todos') {
                            setPlanFilter(row.key);
                            setActiveTab('consultations');
                          }
                        }}
                        className="hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <td className="px-5 py-3.5">
                          <div className="font-semibold text-slate-900">{row.label}</div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            Meta padrão: {row.expectedRepassPercent}%
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-center tabular-nums">
                          <div className="font-semibold text-slate-800">{row.count}</div>
                          <div className="text-[11px] text-slate-500">
                            {row.paidCount} pagas · {row.pendingCount} pend.
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-800">
                          {formatCurrencyBRL(row.predicted)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">
                          {formatCurrencyBRL(row.paidValue)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums font-bold text-emerald-700">
                          {formatCurrencyBRL(row.repassed)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-600">
                          {row.diff > 0 ? formatCurrencyBRL(row.diff) : row.diff < 0 ? `+${formatCurrencyBRL(Math.abs(row.diff))}` : 'R$ 0,00'}
                        </td>
                        <td className="px-5 py-3.5 text-right tabular-nums">
                          <span
                            className={`inline-block font-semibold text-xs px-2 py-0.5 rounded ${
                              row.pct >= row.expectedRepassPercent
                                ? 'bg-emerald-50 text-emerald-700'
                                : row.pct > 0
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {row.pct.toFixed(1)}%
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {planCorrelation.length > 0 && (
                  <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-xs text-slate-800">
                    <tr>
                      <td className="px-5 py-3">Total do Período</td>
                      <td className="px-4 py-3 text-center tabular-nums">{kpis.totalCount}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatCurrencyBRL(kpis.predictedTotal)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatCurrencyBRL(kpis.paidTotal)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">
                        {formatCurrencyBRL(kpis.repassedTotal)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatCurrencyBRL(kpis.differenceVsPredicted)}
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums">
                        {kpis.repassRate.toFixed(1)}%
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

          {/* Earnings Feedbacks + 6-Month Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Deterministic Earnings Feedback Panel */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">Feedbacks de Ganhos</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Indicadores objetivos calculados diretamente sobre os lançamentos do período.
                </p>

                <div className="mt-4 divide-y divide-slate-100">
                  {/* Period Comparison */}
                  <div className="py-3 flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-800">
                        Comparação com {periodRange.prevLabel || 'período anterior'}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {periodRange.prevLabel
                          ? `Anterior: ${formatCurrencyBRL(kpis.prevPredicted)} previsto · ${formatCurrencyBRL(kpis.prevRepassed)} repassado`
                          : 'Selecione um mês ou intervalo para comparar com o período anterior.'}
                      </div>
                    </div>
                    {kpis.predictedGrowthPct !== null && (
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-bold tabular-nums px-2 py-1 rounded ${
                          kpis.predictedGrowthPct >= 0
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-red-50 text-red-700'
                        }`}
                      >
                        {kpis.predictedGrowthPct >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
                        {kpis.predictedGrowthPct >= 0 ? '+' : ''}
                        {kpis.predictedGrowthPct.toFixed(1)}%
                      </span>
                    )}
                  </div>

                  {/* Repass Conversion */}
                  <div className="py-3 flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-800">
                        Taxa de Conciliação de Repasse
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {kpis.differenceVsPredicted > 0
                          ? `Faltam ${formatCurrencyBRL(kpis.differenceVsPredicted)} entre o valor previsto e o já repassado.`
                          : kpis.repassedTotal > 0
                          ? 'Os repasses recebidos cobrem 100% do valor previsto no período.'
                          : 'Ainda não há repasses lançados neste período.'}
                      </div>
                    </div>
                    <span className="text-xs font-bold font-mono tabular-nums text-blue-900">
                      {kpis.repassRate.toFixed(1)}%
                    </span>
                  </div>

                  {/* Top Plan */}
                  <div className="py-3 flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-800">
                        Plano com Maior Participação
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {topPlan
                          ? `${topPlan.label} representa ${kpis.predictedTotal > 0 ? ((topPlan.predicted / kpis.predictedTotal) * 100).toFixed(0) : 0}% do faturamento (${topPlan.count} consultas).`
                          : 'Sem movimentação no período selecionado.'}
                      </div>
                    </div>
                    {topPlan && (
                      <span className="text-xs font-bold font-mono tabular-nums text-slate-900">
                        {formatCurrencyBRL(topPlan.predicted)}
                      </span>
                    )}
                  </div>

                  {/* Unpaid Alert Insight */}
                  <div className="py-3 flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-800">
                        Saúde de Recebimento na Recepção
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {unpaidSummary.overdueAppointments.length > 0
                          ? `${unpaidSummary.overdueAppointments.length} consultas vencidas aguardam baixa (${formatCurrencyBRL(unpaidSummary.totalUnpaidValue)}).`
                          : 'Nenhuma consulta vencida sem baixa de pagamento.'}
                      </div>
                    </div>
                    <span
                      className={`text-xs font-bold tabular-nums px-2 py-0.5 rounded ${
                        unpaidSummary.overdueAppointments.length > 0
                          ? 'bg-amber-50 text-amber-800'
                          : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {unpaidSummary.overdueAppointments.length > 0 ? 'Atenção' : 'Em dia'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* 6-Month Bar Comparison Chart */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Evolução Mensal (Previsto × Repassado)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Últimos 6 meses comparando o valor das consultas com os repasses recebidos.
                  </p>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-600 shrink-0">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-blue-900 inline-block" />
                    Previsto
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 inline-block" />
                    Repassado
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-6 gap-3 items-end h-52 pt-4 border-b border-slate-200 pb-2">
                {sixMonthTrend.map(item => {
                  const predHeight = Math.max(4, Math.round((item.predicted / maxTrendValue) * 100));
                  const repHeight = Math.max(
                    item.repassed > 0 ? 4 : 0,
                    Math.round((item.repassed / maxTrendValue) * 100)
                  );
                  return (
                    <div key={item.ym} className="flex flex-col items-center h-full justify-end group">
                      <div className="flex items-end justify-center gap-1.5 w-full h-36">
                        <div
                          className="w-4 sm:w-5 bg-blue-900 rounded-t transition-all duration-300"
                          style={{ height: `${item.predicted > 0 ? predHeight : 2}%`, opacity: item.predicted > 0 ? 1 : 0.15 }}
                          title={`Previsto ${item.shortLabel}: ${formatCurrencyBRL(item.predicted)}`}
                        />
                        <div
                          className="w-4 sm:w-5 bg-emerald-600 rounded-t transition-all duration-300"
                          style={{ height: `${item.repassed > 0 ? repHeight : 2}%`, opacity: item.repassed > 0 ? 1 : 0.15 }}
                          title={`Repassado ${item.shortLabel}: ${formatCurrencyBRL(item.repassed)}`}
                        />
                      </div>
                      <div className="mt-2 text-center">
                        <div className="text-[11px] font-semibold text-slate-700 tabular-nums">
                          {item.shortLabel}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono tabular-nums truncate max-w-[74px]">
                          {formatCurrencyBRL(item.repassed)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Doctor Breakdown Table (when viewing all doctors) */}
          {doctorCorrelation.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Resumo por Profissional</h3>
                <span className="text-xs text-slate-500 tabular-nums">
                  {doctorCorrelation.length} {doctorCorrelation.length === 1 ? 'profissional' : 'profissionais'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500 font-semibold">
                    <tr>
                      <th className="px-5 py-2.5">Médico</th>
                      <th className="px-4 py-2.5 text-center">Consultas</th>
                      <th className="px-4 py-2.5 text-right">Previsto</th>
                      <th className="px-4 py-2.5 text-right">Pago</th>
                      <th className="px-5 py-2.5 text-right">Repassado (Vinculado)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {doctorCorrelation.map(doc => (
                      <tr key={doc.id} className="hover:bg-slate-50">
                        <td className="px-5 py-3 font-medium text-slate-900">Dr(a). {doc.name}</td>
                        <td className="px-4 py-3 text-center tabular-nums text-slate-700">
                          {doc.count} <span className="text-slate-400">({doc.paidCount} pagas)</span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800">
                          {formatCurrencyBRL(doc.predicted)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                          {formatCurrencyBRL(doc.paid)}
                        </td>
                        <td className="px-5 py-3 text-right font-mono tabular-nums font-bold text-emerald-700">
                          {formatCurrencyBRL(doc.repassed)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: CONSULTATIONS & PAYMENT CHECKOFF ==================== */}
      {activeTab === 'consultations' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/70">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `Do período (${periodAppointments.length})` },
                  { id: 'overdue', label: `Não pagas / Vencidas (${unpaidSummary.overdueAppointments.length})` },
                  { id: 'unlinked', label: 'Sem repasse vinculado' },
                  { id: 'paid', label: 'Pagas' },
                  { id: 'pending', label: 'Pendentes' },
                ] as { id: ConsultationQuickFilter; label: string }[]
              ).map(chip => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setConsultQuickFilter(chip.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors border ${
                    consultQuickFilter === chip.id
                      ? chip.id === 'overdue'
                        ? 'bg-amber-100 text-amber-900 border-amber-300'
                        : 'bg-blue-900 text-white border-blue-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-72">
              <Search size={15} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Buscar paciente, médico ou plano..."
                value={consultSearch}
                onChange={e => setConsultSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500 font-semibold">
                <tr>
                  <th className="px-5 py-3">Data / Hora</th>
                  <th className="px-4 py-3">Paciente · Profissional</th>
                  <th className="px-4 py-3">Plano · Tipo</th>
                  <th className="px-4 py-3 text-right">Valor</th>
                  <th className="px-4 py-3">Pagamento</th>
                  <th className="px-5 py-3">Repasse</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleConsultations.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-400">
                      Nenhuma consulta encontrada para este filtro.
                    </td>
                  </tr>
                ) : (
                  visibleConsultations.map(apt => {
                    const isOverdue = overdueIdSet.has(apt.id);
                    const daysOver = isOverdue ? getDaysOverdue((apt.date || '').split('T')[0], todayStr) : 0;
                    const linkedReps = repassesByAppointmentId.get(apt.id) || [];
                    const defaultVal = getDefaultPriceForAppointment(apt.plan, apt.type, pricingRules);
                    const isMissingPrice = Number(apt.price || 0) <= 0 && defaultVal > 0;

                    return (
                      <tr
                        key={apt.id}
                        className={`transition-colors ${
                          isOverdue ? 'bg-amber-50/40 hover:bg-amber-50/80' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-5 py-3.5 whitespace-nowrap tabular-nums">
                          <div className="font-medium text-slate-900">{formatSafeDateBR(apt.date)}</div>
                          <div className="text-xs text-slate-500">{apt.start_time || '—'}</div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="font-semibold text-slate-900">
                            {apt.patient?.name || 'Paciente'}
                          </div>
                          <div className="text-xs text-slate-500">
                            Dr(a). {apt.doctor?.name || '—'}
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="font-medium text-slate-800">
                            {getPlanLabel(apt.plan, pricingRules)}
                          </div>
                          <div className="text-xs text-slate-500">
                            {getAppointmentTypeLabel(apt.type)}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          {editingPriceId === apt.id ? (
                            <div className="inline-flex items-center gap-1 justify-end">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={editingPriceValue}
                                onChange={e => setEditingPriceValue(e.target.value)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') handleSaveInlinePrice(apt);
                                  if (e.key === 'Escape') setEditingPriceId(null);
                                }}
                                autoFocus
                                className="w-24 px-2 py-1 text-xs font-mono text-right border border-blue-500 rounded outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleSaveInlinePrice(apt)}
                                className="p-1 text-emerald-700 hover:bg-emerald-50 rounded"
                                title="Salvar valor"
                              >
                                <Check size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingPriceId(null)}
                                className="p-1 text-slate-400 hover:bg-slate-100 rounded"
                                title="Cancelar"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-col items-end gap-1">
                              <div className="inline-flex items-center gap-1.5">
                                <span className="font-mono font-semibold tabular-nums text-slate-900">
                                  {formatCurrencyBRL(Number(apt.price) || 0)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPriceId(apt.id);
                                    setEditingPriceValue(String(Number(apt.price || 0).toFixed(2)));
                                  }}
                                  className="p-1 text-slate-400 hover:text-blue-900 rounded hover:bg-slate-100"
                                  title="Editar valor da consulta"
                                >
                                  <Pencil size={12} />
                                </button>
                              </div>
                              {isMissingPrice && (
                                <button
                                  type="button"
                                  onClick={() => handleSaveInlinePrice(apt, defaultVal)}
                                  className="text-[11px] font-semibold text-blue-800 hover:underline tabular-nums"
                                >
                                  Usar padrão ({formatCurrencyBRL(defaultVal)})
                                </button>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleTogglePaid(apt)}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                                apt.status === 'completed'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                  : isOverdue
                                  ? 'bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200'
                                  : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                              }`}
                              title={
                                apt.status === 'completed'
                                  ? 'Clique para marcar como pendente'
                                  : 'Clique para dar baixa como pago'
                              }
                            >
                              {apt.status === 'completed' ? <CheckCircle size={13} /> : <Clock size={13} />}
                              {apt.status === 'completed'
                                ? 'Pago'
                                : isOverdue
                                ? daysOver > 0
                                  ? `Em aberto (${daysOver}d)`
                                  : 'Em aberto (hoje)'
                                : 'Pendente'}
                            </button>

                            {apt.status === 'scheduled' && (
                              <button
                                type="button"
                                onClick={() => handleCancelUnpaid(apt)}
                                className="p-1 text-slate-400 hover:text-red-600 rounded hover:bg-red-50 transition-colors"
                                title="Paciente faltou / cancelar consulta"
                              >
                                <Ban size={13} />
                              </button>
                            )}
                          </div>
                        </td>

                        <td className="px-5 py-3.5 whitespace-nowrap">
                          {linkedReps.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => setInspectRepass(linkedReps[0])}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-900 tabular-nums"
                            >
                              <Link2 size={13} />
                              Repassado ({formatSafeDateBR(linkedReps[0].date)})
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openNewRepassModal(apt)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-blue-900 hover:text-blue-700 hover:underline"
                            >
                              <Link2 size={13} />
                              Vincular a repasse
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: REPASSES ==================== */}
      {activeTab === 'repasses' && (
        <div className="space-y-5">
          {/* Simple 3-step guide for receptionists */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Como registrar um repasse</h3>
              <p className="text-xs text-slate-600 mt-1">
                1. Clique em <strong>Registrar Repasse</strong> · 2. Informe a data, convênio e o valor que realmente entrou na conta · 3. Marque as consultas correspondentes para conciliar automaticamente.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openNewRepassModal()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors self-start lg:self-center"
            >
              <Plus size={14} />
              Registrar Novo Repasse
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Repasses Registrados — {periodRange.label}
              </h3>
              <span className="text-xs text-slate-500 tabular-nums">
                Total no período:{' '}
                <strong className="text-emerald-700 font-mono">
                  {formatCurrencyBRL(kpis.repassedTotal)}
                </strong>
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500 font-semibold">
                  <tr>
                    <th className="px-5 py-3">Data</th>
                    <th className="px-4 py-3">Descrição · Forma</th>
                    <th className="px-4 py-3">Plano</th>
                    <th className="px-4 py-3 text-center">Consultas Vinculadas</th>
                    <th className="px-4 py-3 text-right">Previsto (Vínculos)</th>
                    <th className="px-4 py-3 text-right">Valor Repassado</th>
                    <th className="px-4 py-3 text-right">Diferença</th>
                    <th className="px-5 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {periodRepasses.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-5 py-12 text-center text-sm text-slate-400">
                        Nenhum repasse registrado para {periodRange.label}. Clique em &ldquo;Registrar Repasse&rdquo; para lançar o primeiro.
                      </td>
                    </tr>
                  ) : (
                    periodRepasses.map(rep => {
                      const linkedApts = (rep.linkedAppointmentIds || [])
                        .map(id => appointmentMap.get(id))
                        .filter((a): a is Appointment => Boolean(a));
                      const linkedSum = linkedApts.reduce((s, a) => s + (Number(a.price) || 0), 0);
                      const effectiveRepassed = getRepassEffectiveAmount(rep);
                      const diff = linkedApts.length > 0 ? linkedSum - Number(rep.amount || 0) : 0;

                      return (
                        <tr key={rep.id} className="hover:bg-slate-50 transition-colors">
                          <td className="px-5 py-3.5 whitespace-nowrap font-mono text-xs text-slate-700 tabular-nums">
                            {formatSafeDateBR(rep.date)}
                          </td>

                          <td className="px-4 py-3.5">
                            <div className="font-semibold text-slate-900">{rep.description}</div>
                            <div className="text-xs text-slate-500">
                              {rep.paymentMethod}
                              {rep.notes ? ` · ${rep.notes}` : ''}
                            </div>
                          </td>

                          <td className="px-4 py-3.5 text-slate-700">
                            {rep.plan === 'todos' ? 'Vários planos' : getPlanLabel(rep.plan, pricingRules)}
                          </td>

                          <td className="px-4 py-3.5 text-center tabular-nums">
                            {linkedApts.length > 0 ? (
                              <button
                                type="button"
                                onClick={() => setInspectRepass(rep)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-900 hover:bg-blue-100 text-xs font-semibold transition-colors"
                              >
                                <Link2 size={12} />
                                {linkedApts.length} {linkedApts.length === 1 ? 'consulta' : 'consultas'}
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">Sem vínculo</span>
                            )}
                          </td>

                          <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">
                            {linkedApts.length > 0 ? formatCurrencyBRL(linkedSum) : '—'}
                          </td>

                          <td className="px-4 py-3.5 text-right font-mono tabular-nums font-bold text-emerald-700">
                            {formatCurrencyBRL(effectiveRepassed)}
                          </td>

                          <td className="px-4 py-3.5 text-right font-mono tabular-nums text-xs">
                            {linkedApts.length === 0 ? (
                              <span className="text-slate-400">—</span>
                            ) : Math.abs(diff) < 0.01 ? (
                              <span className="text-emerald-700 font-semibold">Exato</span>
                            ) : diff > 0 ? (
                              <span className="text-amber-700 font-semibold">-{formatCurrencyBRL(diff)}</span>
                            ) : (
                              <span className="text-blue-700 font-semibold">+{formatCurrencyBRL(Math.abs(diff))}</span>
                            )}
                          </td>

                          <td className="px-5 py-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditRepassModal(rep)}
                                className="p-1.5 text-slate-500 hover:text-blue-900 hover:bg-slate-100 rounded-lg transition-colors"
                                title="Editar repasse e vínculos"
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteRepass(rep)}
                                className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                title="Excluir repasse"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: DEFAULT PRICING RULES ==================== */}
      {activeTab === 'pricing' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Valores Padrão por Plano e Tipo de Consulta
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Ao agendar uma consulta na Agenda, o sistema preenche automaticamente o preço com base nesta tabela.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleResetDefaultPricing}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap transition-colors"
                >
                  Restaurar Padrões
                </button>
                <button
                  type="button"
                  onClick={handleSavePricingRules}
                  disabled={savingPricing}
                  className="px-4 py-2 rounded-lg bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-60"
                >
                  {savingPricing ? 'Salvando...' : 'Salvar Tabela de Valores'}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500 font-semibold">
                  <tr>
                    <th className="px-5 py-3">Nome do Plano / Convênio</th>
                    <th className="px-4 py-3">1ª Consulta (R$)</th>
                    <th className="px-4 py-3">Retorno (R$)</th>
                    <th className="px-4 py-3">Exame / Continuidade (R$)</th>
                    <th className="px-4 py-3">Repasse Esperado (%)</th>
                    <th className="px-5 py-3 text-right">Remover</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {draftRules.map(rule => (
                    <tr key={rule.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3">
                        <input
                          type="text"
                          value={rule.label}
                          onChange={e => handleUpdateDraftRule(rule.id, 'label', e.target.value)}
                          className="w-full min-w-[160px] px-2.5 py-1.5 text-sm font-medium text-slate-900 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-600"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={rule.firstPrice}
                          onChange={e => handleUpdateDraftRule(rule.id, 'firstPrice', e.target.value)}
                          className="w-28 px-2.5 py-1.5 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-600"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={rule.returnPrice}
                          onChange={e => handleUpdateDraftRule(rule.id, 'returnPrice', e.target.value)}
                          className="w-28 px-2.5 py-1.5 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-600"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={rule.continuityPrice}
                          onChange={e => handleUpdateDraftRule(rule.id, 'continuityPrice', e.target.value)}
                          className="w-28 px-2.5 py-1.5 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-600"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            step="1"
                            min="0"
                            max="100"
                            value={rule.expectedRepassPercent}
                            onChange={e => handleUpdateDraftRule(rule.id, 'expectedRepassPercent', e.target.value)}
                            className="w-20 px-2.5 py-1.5 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-600"
                          />
                          <span className="text-xs text-slate-500">%</span>
                        </div>
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleRemoveDraftPlan(rule.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                          title="Remover plano"
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Add New Plan Row */}
            <form
              onSubmit={handleAddDraftPlan}
              className="p-4 bg-slate-50 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
            >
              <div className="lg:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Adicionar Novo Plano / Convênio
                </label>
                <input
                  type="text"
                  placeholder="Ex: Bradesco Saúde"
                  value={newPlanLabel}
                  onChange={e => setNewPlanLabel(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">1ª Consulta (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={newPlanFirst}
                  onChange={e => setNewPlanFirst(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Retorno (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={newPlanReturn}
                  onChange={e => setNewPlanReturn(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Exame / Cont. (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={newPlanCont}
                  onChange={e => setNewPlanCont(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-600"
                />
              </div>
              <div className="flex items-end gap-2">
                <div className="w-20">
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Rep. %</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={newPlanPercent}
                    onChange={e => setNewPlanPercent(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-600"
                  />
                </div>
                <button
                  type="submit"
                  className="flex-1 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap transition-colors"
                >
                  + Adicionar
                </button>
              </div>
            </form>
          </div>

          {/* Batch utility for existing $0 consultations */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-slate-900">
                Corrigir consultas antigas sem valor preenchido
              </div>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                Existem atualmente <strong>{unpaidSummary.missingPriceAppointments.length}</strong> consultas vencidas com valor R$ 0,00 que possuem preço padrão configurado.
              </p>
            </div>
            <button
              type="button"
              onClick={handleBatchApplyDefaultPrices}
              disabled={applyingBatchDefaults || unpaidSummary.missingPriceAppointments.length === 0}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
            >
              {applyingBatchDefaults ? 'Aplicando...' : 'Aplicar Valores Padrão Agora'}
            </button>
          </div>
        </div>
      )}

      {/* ==================== MODAL: REGISTER / EDIT REPASS & LINK CONSULTATIONS ==================== */}
      {isRepassModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {editingRepassId ? 'Editar Repasse e Vínculos' : 'Registrar Repasse Recebido'}
                </h3>
                <p className="text-xs text-slate-500">
                  Informe o valor recebido e selecione as consultas que pertencem a este repasse.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsRepassModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveRepass} className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Step 1: Repass Details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Data do Repasse</label>
                  <input
                    type="date"
                    required
                    value={repassDate}
                    onChange={e => setRepassDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:border-blue-600 tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Plano / Convênio</label>
                  <select
                    value={repassPlan}
                    onChange={e => setRepassPlan(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:border-blue-600 bg-white"
                  >
                    <option value="todos">Todos / Vários planos</option>
                    {allPlanOptions.map(p => (
                      <option key={p.key} value={p.key}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Forma de Recebimento</label>
                  <select
                    value={repassMethod}
                    onChange={e => setRepassMethod(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:border-blue-600 bg-white"
                  >
                    <option value="Transferência Bancária">Transferência Bancária</option>
                    <option value="PIX">PIX</option>
                    <option value="Lote Convênio">Lote Convênio</option>
                    <option value="Dinheiro">Dinheiro</option>
                    <option value="Cartão">Cartão</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Valor Repassado (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    placeholder="0,00"
                    value={repassAmount}
                    onChange={e => setRepassAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono font-bold text-emerald-800 border border-slate-300 rounded-lg outline-none focus:border-blue-600 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Descrição / Identificação</label>
                  <input
                    type="text"
                    placeholder="Ex: Lote Unimed Outubro / Repasse Dr. João"
                    value={repassDesc}
                    onChange={e => setRepassDesc(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Observações (opcional)</label>
                  <input
                    type="text"
                    placeholder="Ex: Desconto de taxa administrativa"
                    value={repassNotes}
                    onChange={e => setRepassNotes(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              {/* Step 2: Link Consultations */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      Vincular Consultas a este Repasse
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      {repassLinkedIds.length} selecionadas · Soma prevista:{' '}
                      <strong className="text-slate-900 font-mono">{formatCurrencyBRL(repassSelectedSum)}</strong>
                      {repassSelectedSum > 0 && (
                        <button
                          type="button"
                          onClick={() => setRepassAmount(repassSelectedSum.toFixed(2))}
                          className="ml-2 text-blue-900 font-semibold hover:underline"
                        >
                          Usar soma no valor repassado
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={repassShowAlreadyLinked}
                        onChange={e => setRepassShowAlreadyLinked(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Mostrar já vinculadas
                    </label>
                    <button
                      type="button"
                      onClick={handleSelectAllVisibleForRepass}
                      className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
                    >
                      Marcar visíveis
                    </button>
                  </div>
                </div>

                <div className="p-2.5 border-b border-slate-200 bg-white">
                  <div className="relative">
                    <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Filtrar consultas por paciente, médico ou data (DD/MM/AAAA)..."
                      value={repassSearch}
                      onChange={e => setRepassSearch(e.target.value)}
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {repassCandidateAppointments.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400">
                      Nenhuma consulta disponível para vincular com estes filtros.
                    </div>
                  ) : (
                    repassCandidateAppointments.map(apt => {
                      const checked = repassLinkedIds.includes(apt.id);
                      return (
                        <label
                          key={apt.id}
                          className={`px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                            checked ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRepassAppointment(apt.id)}
                              className="rounded border-slate-300 text-blue-900"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 truncate">
                                {apt.patient?.name || 'Paciente'}{' '}
                                <span className="font-normal text-slate-500">
                                  · Dr(a). {apt.doctor?.name || '—'}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 tabular-nums">
                                {formatSafeDateBR(apt.date)} {apt.start_time || ''} ·{' '}
                                {getPlanLabel(apt.plan, pricingRules)} ·{' '}
                                {apt.status === 'completed' ? 'Pago' : 'Pendente'}
                              </div>
                            </div>
                          </div>
                          <div className="text-xs font-mono font-bold text-slate-800 tabular-nums shrink-0">
                            {formatCurrencyBRL(Number(apt.price) || 0)}
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={repassMarkAsPaid}
                  onChange={e => setRepassMarkAsPaid(e.target.checked)}
                  className="rounded border-slate-300 text-blue-900"
                />
                Marcar automaticamente como <strong>Pagas</strong> as consultas selecionadas acima que ainda estiverem pendentes
              </label>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
                <div className="text-xs text-slate-500 tabular-nums">
                  {repassAmount && repassSelectedSum > 0 && (
                    <span>
                      Diferença vs consultas:{' '}
                      <strong className="font-mono text-slate-800">
                        {formatCurrencyBRL((parseFloat(repassAmount.replace(',', '.')) || 0) - repassSelectedSum)}
                      </strong>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsRepassModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingRepass}
                    className="px-5 py-2 rounded-lg bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold disabled:opacity-60"
                  >
                    {savingRepass ? 'Salvando...' : editingRepassId ? 'Salvar Alterações' : 'Salvar Repasse'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: INSPECT LINKED CONSULTATIONS FOR REPASS ==================== */}
      {inspectRepass && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">{inspectRepass.description}</h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  {formatSafeDateBR(inspectRepass.date)} · {inspectRepass.paymentMethod} · Repassado:{' '}
                  <strong className="text-emerald-700 font-mono">
                    {formatCurrencyBRL(inspectRepass.amount)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectRepass(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
              {(inspectRepass.linkedAppointmentIds || []).map(id => {
                const apt = appointmentMap.get(id);
                if (!apt) {
                  return (
                    <div key={id} className="px-5 py-3 text-xs text-slate-400">
                      Consulta removida ({id})
                    </div>
                  );
                }
                return (
                  <div key={id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        {apt.patient?.name || 'Paciente'}
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {formatSafeDateBR(apt.date)} {apt.start_time || ''} · Dr(a). {apt.doctor?.name || '—'} ·{' '}
                        {getPlanLabel(apt.plan, pricingRules)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-mono font-semibold text-slate-900 tabular-nums">
                        {formatCurrencyBRL(Number(apt.price) || 0)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {apt.status === 'completed' ? 'Pago' : 'Pendente'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-between items-center">
              <button
                type="button"
                onClick={() => {
                  const target = inspectRepass;
                  setInspectRepass(null);
                  openEditRepassModal(target);
                }}
                className="text-xs font-semibold text-blue-900 hover:underline"
              >
                Editar vínculos deste repasse
              </button>
              <button
                type="button"
                onClick={() => setInspectRepass(null)}
                className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}