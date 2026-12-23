import { useEffect, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type { BriefingScope, EmailCategory, EmailItem, RuleType, SyncJob, TimeWindow } from "../types";

export const queryKeys = {
  accounts: ["accounts"] as const,
  gmailConfig: ["gmailConfig"] as const,
  settings: ["settings"] as const,
  presets: ["presets"] as const,
  feedback: ["feedback"] as const,
  rules: ["rules"] as const,
  triageStats: ["triageStats"] as const,
  briefing: (scope: BriefingScope, accountId: number | null) =>
    ["briefing", scope, accountId ?? "all"] as const,
  emails: (accountId: number | null, days: TimeWindow, q: string, hideHandled: boolean) =>
    ["emails", accountId ?? "all", days ?? "all", q.trim(), hideHandled] as const,
  emailDetail: (emailId: number | null) => ["emailDetail", emailId] as const,
};

export function useAccounts() {
  return useQuery({
    queryKey: queryKeys.accounts,
    queryFn: async () => (await api.listAccounts()).accounts,
    staleTime: 60_000,
  });
}

export function useSettings() {
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => api.getSettings(),
    staleTime: 60_000,
  });
}

export function useImapPresets(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.presets,
    queryFn: async () => (await api.getPresets()).presets,
    enabled,
    staleTime: 300_000,
  });
}

export function useGmailOAuthConfig(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.gmailConfig,
    queryFn: () => api.getGmailOAuthConfig(),
    enabled,
    staleTime: 60_000,
  });
}

export function useFeedbackSummary(enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.feedback,
    queryFn: () => api.getFeedbackSummary(),
    enabled,
    staleTime: 30_000,
  });
}

export function useRules(enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.rules,
    queryFn: async () => (await api.listRules()).rules,
    enabled,
    staleTime: 30_000,
  });
}

export function useTriageStats(enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.triageStats,
    queryFn: () => api.getTriageStats(),
    enabled,
    staleTime: 30_000,
  });
}

export function useCreateRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { rule_type: RuleType; match_value: string; note?: string }) =>
      api.createRule({ ...payload, apply_existing: true }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.rules });
      qc.invalidateQueries({ queryKey: ["emails"] });
      qc.invalidateQueries({ queryKey: queryKeys.triageStats });
    },
  });
}

export function useDeleteRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.deleteRule(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.rules });
    },
  });
}

export function useBriefing(scope: BriefingScope, accountId: number | null, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.briefing(scope, accountId),
    queryFn: async () => (await api.getBriefing(scope, accountId)).briefing,
    enabled,
    staleTime: 60_000,
  });
}

export function useGenerateBriefing() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ scope, accountId }: { scope: BriefingScope; accountId: number | null }) =>
      api.generateBriefing(scope, accountId),
    onSuccess: (data, vars) => {
      qc.setQueryData(queryKeys.briefing(vars.scope, vars.accountId), data.briefing);
    },
  });
}

export function useEmails(
  accountId: number | null,
  days: TimeWindow,
  q: string,
  hideHandled: boolean
) {
  return useQuery({
    queryKey: queryKeys.emails(accountId, days, q, hideHandled),
    queryFn: async () =>
      (
        await api.listEmails({
          account_id: accountId,
          days: q.trim() ? null : days,
          q,
          hide_handled: hideHandled,
        })
      ).emails,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}

export function useEmailDetail(emailId: number | null) {
  return useQuery({
    queryKey: queryKeys.emailDetail(emailId),
    queryFn: async () => (await api.getEmail(emailId!)).email,
    enabled: emailId !== null,
    staleTime: 60_000,
  });
}

export function useUpdateEmailState() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: ({
      id,
      is_handled,
      is_starred,
      snoozed_until,
      clear_snooze,
    }: {
      id: number;
      is_handled?: boolean;
      is_starred?: boolean;
      snoozed_until?: string | null;
      clear_snooze?: boolean;
    }) => api.updateEmailState(id, { is_handled, is_starred, snoozed_until, clear_snooze }),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ["emails"] });
      const prevLists = qc.getQueriesData<EmailItem[]>({ queryKey: ["emails"] });

      qc.setQueriesData<EmailItem[]>({ queryKey: ["emails"] }, (old) => {
        if (!old) return old;
        return old.map((item) =>
          item.id === vars.id
            ? {
                ...item,
                is_handled: vars.is_handled ?? item.is_handled,
                is_starred: vars.is_starred ?? item.is_starred,
                snoozed_until: vars.clear_snooze
                  ? null
                  : vars.snoozed_until !== undefined
                    ? vars.snoozed_until
                    : item.snoozed_until,
              }
            : item
        );
      });

      qc.setQueryData<EmailItem | undefined>(queryKeys.emailDetail(vars.id), (old) =>
        old
          ? {
              ...old,
              is_handled: vars.is_handled ?? old.is_handled,
              is_starred: vars.is_starred ?? old.is_starred,
              snoozed_until: vars.clear_snooze
                ? null
                : vars.snoozed_until !== undefined
                  ? vars.snoozed_until
                  : old.snoozed_until,
            }
          : old
      );

      return { prevLists };
    },
    onError: (_err, _vars, ctx) => {
      ctx?.prevLists.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSettled: (_data, _err, vars) => {
      qc.invalidateQueries({ queryKey: ["emails"] });
      qc.invalidateQueries({ queryKey: ["snoozedEmails"] });
      qc.invalidateQueries({ queryKey: ["prepCards"] });
      qc.invalidateQueries({ queryKey: queryKeys.emailDetail(vars.id) });
    },
  });
}

export function useSnoozedEmails(accountId: number | null, enabled = true) {
  return useQuery({
    queryKey: ["snoozedEmails", accountId ?? "all"],
    queryFn: async () =>
      (await api.listEmails({ account_id: accountId, only_snoozed: true, group_threads: false }))
        .emails,
    enabled,
    staleTime: 15_000,
  });
}

export function useBatchUpdateEmailState() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ emailIds, isHandled }: { emailIds: number[]; isHandled: boolean }) =>
      api.batchUpdateEmailState(emailIds, isHandled),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["emails"] });
      qc.invalidateQueries({ queryKey: ["prepCards"] });
      qc.invalidateQueries({ queryKey: ["briefing"] });
    },
  });
}

export function usePrepCards(enabled = true) {
  return useQuery({
    queryKey: ["prepCards"],
    queryFn: async () => (await api.listPrepCards(48, false)).cards,
    enabled,
    staleTime: 60_000,
  });
}

export function useDismissPrepCard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (emailId: number) => api.dismissPrepCard(emailId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["prepCards"] });
    },
  });
}

export function useCorrectCategory() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: ({ id, category }: { id: number; category: EmailCategory }) =>
      api.correctCategory(id, category),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ["emails"] });
      const prevLists = qc.getQueriesData<EmailItem[]>({ queryKey: ["emails"] });

      const patchItem = (item: EmailItem): EmailItem =>
        item.id === vars.id
          ? {
              ...item,
              analysis_status: "done",
              analysis: item.analysis
                ? { ...item.analysis, category: vars.category, reason: "用户手动纠偏" }
                : {
                    category: vars.category,
                    summary: item.subject,
                    reason: "用户手动分类",
                    event_time: null,
                    event_end_at: null,
                    event_location: null,
                    tags: [],
                    model_used: "manual",
                  },
            }
          : item;

      qc.setQueriesData<EmailItem[]>({ queryKey: ["emails"] }, (old) =>
        old ? old.map(patchItem) : old
      );
      qc.setQueryData<EmailItem | undefined>(queryKeys.emailDetail(vars.id), (old) =>
        old ? patchItem(old) : old
      );
      return { prevLists };
    },
    onError: (_err, _vars, ctx) => {
      ctx?.prevLists.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSettled: (_data, _err, vars) => {
      qc.invalidateQueries({ queryKey: ["emails"] });
      qc.invalidateQueries({ queryKey: queryKeys.emailDetail(vars.id) });
      qc.invalidateQueries({ queryKey: queryKeys.feedback });
    },
  });
}

export function formatSyncJobMessage(job: SyncJob): string {
  if (job.status === "failed") {
    return `任务异常：${job.error || "未知错误"}`;
  }
  if (job.status === "completed") {
    const errors = (job.result?.accounts || [])
      .filter((a) => a.error)
      .map((a) => `${a.account_name}: ${a.error}`);
    const parts = [
      job.job_type === "sync" ? `同步完成：新增 ${job.total_inserted} 封` : "重新分析完成",
      job.analyzed_ok > 0 ? `AI 分析成功 ${job.analyzed_ok} 封` : null,
      job.analyzed_failed > 0 ? `分析失败 ${job.analyzed_failed} 封` : null,
      job.ai_skipped_reason,
      errors.length ? `异常：${errors.join("；")}` : null,
    ].filter(Boolean);
    return parts.join(" · ");
  }
  if (job.phase === "syncing") {
    const accLabel = job.current_account_name ? ` ${job.current_account_name}` : "";
    return `正在拉取${accLabel} (${Math.min(job.completed_accounts + 1, Math.max(1, job.total_accounts))}/${Math.max(1, job.total_accounts)})…`;
  }
  if (job.phase === "analyzing") {
    const done = job.analyzed_ok + job.analyzed_failed;
    return `AI 分析中 (${done}/${job.total_to_analyze})…`;
  }
  return "正在准备同步任务…";
}

export function useSyncJobController() {
  const qc = useQueryClient();
  const [activeJob, setActiveJob] = useState<SyncJob | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  useEffect(() => {
    api
      .getLatestJob()
      .then((res) => {
        if (res.job && res.job.status === "running") {
          setActiveJob(res.job);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!activeJob || activeJob.status !== "running") return;

    const es = new EventSource(`/api/emails/jobs/${activeJob.id}/events`);
    let closed = false;

    const handleSnapshot = (snap: SyncJob) => {
      setActiveJob(snap);
      if (snap.status === "completed" || snap.status === "failed") {
        setBanner(formatSyncJobMessage(snap));
        qc.invalidateQueries({ queryKey: ["emails"] });
        qc.invalidateQueries({ queryKey: queryKeys.accounts });
        qc.invalidateQueries({ queryKey: ["briefing"] });
        es.close();
        closed = true;
      }
    };

    es.onmessage = (ev) => {
      try {
        const snap = JSON.parse(ev.data) as SyncJob;
        handleSnapshot(snap);
      } catch {
        // ignore keep-alives
      }
    };

    es.onerror = () => {
      if (closed) return;
      es.close();
      api
        .getJob(activeJob.id)
        .then((res) => handleSnapshot(res.job))
        .catch(() => {});
    };

    return () => {
      closed = true;
      es.close();
    };
  }, [activeJob?.id, activeJob?.status, qc]);

  const startSync = async (opts?: { account_id?: number | null; days?: number }) => {
    setBanner(null);
    try {
      const res = await api.startSyncAsync(opts);
      setActiveJob(res.job);
    } catch (err) {
      setBanner(`启动同步失败：${(err as Error).message}`);
    }
  };

  const startReanalyze = async (opts?: { forceAll?: boolean; days?: number | null }) => {
    setBanner(null);
    try {
      const res = await api.startReanalyzeAsync(opts);
      setActiveJob(res.job);
    } catch (err) {
      setBanner(`启动分析失败：${(err as Error).message}`);
    }
  };

  const isRunning = activeJob?.status === "running";

  return {
    activeJob,
    isRunning,
    banner,
    setBanner,
    startSync,
    startReanalyze,
  };
}

/**
 * Subscribe to the backend global SSE channel (/api/events) so silent background syncs
 * and auto-refreshed briefings update the UI seamlessly without any spinners or banners.
 */
export function useRealtimeEvents() {
  const qc = useQueryClient();

  useEffect(() => {
    const es = new EventSource("/api/events");

    const onEmailsUpdated = () => {
      qc.invalidateQueries({ queryKey: ["emails"] });
      qc.invalidateQueries({ queryKey: queryKeys.accounts });
      qc.invalidateQueries({ queryKey: queryKeys.triageStats });
    };

    const onBriefingUpdated = () => {
      qc.invalidateQueries({ queryKey: ["briefing"] });
    };

    es.addEventListener("emails_updated", onEmailsUpdated);
    es.addEventListener("briefing_updated", onBriefingUpdated);

    return () => {
      es.removeEventListener("emails_updated", onEmailsUpdated);
      es.removeEventListener("briefing_updated", onBriefingUpdated);
      es.close();
    };
  }, [qc]);
}

export function useRadars(includeArchived = true) {
  return useQuery({
    queryKey: ["radars", includeArchived],
    queryFn: async () => (await api.listRadars(includeArchived)).radars,
    staleTime: 30_000,
  });
}

export function useRadarTimeline(radarId: number | null, days?: number | null) {
  return useQuery({
    queryKey: ["radarTimeline", radarId, days ?? null],
    queryFn: async () => await api.getRadarTimeline(radarId!, days),
    enabled: radarId !== null,
    staleTime: 15_000,
  });
}

export function useMaterials(enabled = true) {
  return useQuery({
    queryKey: ["materials"],
    queryFn: async () => (await api.listMaterials()).materials,
    enabled,
    staleTime: 30_000,
  });
}
