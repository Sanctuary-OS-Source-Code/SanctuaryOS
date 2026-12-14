import React, { useEffect, useMemo, useState } from 'react';
import { supabase, supabaseAuth, spokeOversightFrom } from '../supabase';
import { useLexicon } from '../LexiconContext';
import { useStore } from '../store';
import {
  ActionButton,
  CustomComplianceDropdown,
  CustomDropdown,
  EmptyState,
  fetchAllPaginated,
  handleOpenUrl,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelHeroCard,
  SidePanelPillToggle,
  StatBox,
  VAULT_CHIP_CLASS,
} from '../shared';
import { UniversalCard } from '../components/universal/UniversalCard';
import { UniversalInput } from '../components/universal/UniversalLayout';
import { openSanctuaryContextMenu } from '../shared-components/ContextMenu';
import { DynamicArtifactPreviewBanner } from '../chameleon-components/ThemeCard';
import { SharedMetadataEditorSidePanel } from '../side-panels/SharedMetadataEditorSidePanel';
import {
  ElevatedHubLayout,
  formatOverviewTabMeta,
  HubListGrid,
  SidePanelTitleInput,
  UniversalGroup,
  UniversalTextArea,
} from '../components/layouts/ElevatedHubLayout';
import {
  CommandScreenBody,
  CommandScreenMain,
  CommandScreenQuickLink,
  CommandScreenSectionHeading,
  CommandScreenSidebar,
} from './SharedCommandScreenLayout';
import { LiquidGlassAlertCard } from '../components/BlueprintPatchReadiness';
import { logArchitectAction } from '../lib/audit';
import { invalidateNexusCatalogCache } from '../utils/nexusCatalogStats';
import DmcaOversightQueueSection, {
  DmcaLaneLeadCard,
  DmcaNoticeCard,
  DmcaNoticeReviewSidePanel,
  fetchDmcaQueueNotices,
} from './compliance/DmcaOversightQueueSection';
import {
  filterDmcaNotices,
  getNoticeActiveTimerInfo,
  normalizeExternalUrl,
  partitionDmcaNoticesByLane,
  resolveActiveGatewayGameId,
  type ResolvedDmcaTargetEntry,
} from './compliance/dmcaQueueHelpers';
import {
  getReportActCategoryLabel,
  getReportActStatusMeta,
} from './compliance/ReportActPreservationSidePanel';
import {
  ComplianceQuickTemplatePicker,
  getFclModerationTemplates,
  getReportActCustodyTemplates,
} from './compliance/complianceTemplates';
import {
  fetchSpokeComplianceInfractions,
  formatInfractionSeverityMeta,
  type SpokeComplianceInfraction,
} from '../utils/spokeInfractionsClient';
import { formatSanctuaryDate } from '../utils/dateUtils';
import type { MasonComplianceAppealInfo } from '../side-panels/MasonComplianceAppealSidePanel';

type SpokeComplianceTabId =
  | 'overview'
  | 'report_act'
  | 'take_it_down'
  | 'dmca'
  | 'pending'
  | 'confirmed';

export default function SAComplianceOversight({
  initialFilter,
  setInitialFilter: _setInitialFilter,
  onOpenManualFlag,
}: any) {
  const { t } = useLexicon();
  const dateFormat = useStore((s) => s.dateFormat);
  const [mods, setMods] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [masonsList, setMasonsList] = useState<any[]>([]);
  const [metadataMod, setMetadataMod] = useState<any>(null);
  const [filterTier, setFilterTier] = useState<number | null>(null);
  const [filterStatus, setFilterStatus] = useState<SpokeComplianceTabId>(() => {
    if (initialFilter === 'report_act') return 'report_act';
    if (initialFilter === 'take_it_down') return 'take_it_down';
    if (initialFilter === 'dmca') return 'dmca';
    if (initialFilter === 'quarantined' || initialFilter === 'confirmed') return 'confirmed';
    if (initialFilter === 'pending') return 'pending';
    return 'overview';
  });
  const [search, setSearch] = useState('');

  const [selectedMod, setSelectedMod] = useState<any | null>(null);
  const [editTier, setEditTier] = useState<number>(0);
  const [editReason, setEditReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [status, setStatus] = useState('');

  const [allLegalNotices, setAllLegalNotices] = useState<any[]>([]);
  const [legalGamesMap, setLegalGamesMap] = useState<Record<string, any>>({});
  const [legalResolvedTargetsMap, setLegalResolvedTargetsMap] = useState<
    Record<string, ResolvedDmcaTargetEntry>
  >({});
  const [selectedOverviewNotice, setSelectedOverviewNotice] = useState<any | null>(null);
  const [dmcaActivityFilter, setDmcaActivityFilter] = useState<'all' | 'active' | 'settled'>('all');

  const [reportActReceipts, setReportActReceipts] = useState<any[]>([]);
  const [isEscalateReportActOpen, setIsEscalateReportActOpen] = useState(false);
  const [escalateTargetInput, setEscalateTargetInput] = useState('');
  const [escalateCategory, setEscalateCategory] = useState('csam_2258a');
  const [escalateUrlInput, setEscalateUrlInput] = useState('');
  const [escalateNotes, setEscalateNotes] = useState('');
  const [isEscalatingReportAct, setIsEscalatingReportAct] = useState(false);

  const [spokeInfractions, setSpokeInfractions] = useState<SpokeComplianceInfraction[]>([]);
  const [appealsByModId, setAppealsByModId] = useState<Record<string, MasonComplianceAppealInfo>>({});
  const [appealFilter, setAppealFilter] = useState<'all' | 'appeals_open'>('all');

  // Family & Tracked Hashes state inside Enforcement drawer
  const [trackedHashes, setTrackedHashes] = useState<any[]>([]);
  const [familyRelations, setFamilyRelations] = useState<any[]>([]);
  const [newTrackedHash, setNewTrackedHash] = useState('');
  const [newTrackedLabel, setNewTrackedLabel] = useState('');
  const [familyLinkSearch, setFamilyLinkSearch] = useState('');
  const [familyLinkResults, setFamilyLinkResults] = useState<any[]>([]);
  const [familyRelType, setFamilyRelType] = useState<'addon' | 'twin' | 'flavor' | 'beta'>('addon');
  const [cascadeFamily, setCascadeFamily] = useState(true);
  const [isMutatingFamily, setIsMutatingFamily] = useState(false);

  const loadFamilyAndHashes = async (modId: string) => {
    if (!modId) {
      setTrackedHashes([]);
      setFamilyRelations([]);
      return;
    }
    const [{ data: verRows }, { data: relRows }] = await Promise.all([
      spokeOversightFrom('mod_versions')
        .select('id, mod_id, dna_hash, version_label, created_at')
        .eq('mod_id', modId)
        .order('created_at', { ascending: false }),
      spokeOversightFrom('mod_relationships')
        .select('id, parent_id, child_id, relationship_type')
        .or(`parent_id.eq.${modId},child_id.eq.${modId}`),
    ]);
    setTrackedHashes(Array.isArray(verRows) ? verRows : []);

    const rows = Array.isArray(relRows) ? relRows : [];
    const peerIds = Array.from(
      new Set(
        rows
          .map((r: any) => (String(r.parent_id) === String(modId) ? r.child_id : r.parent_id))
          .filter(Boolean)
          .map(String)
      )
    );
    const peerMap = new Map<string, any>();
    if (peerIds.length > 0) {
      const { data: peerMods } = await spokeOversightFrom('mods')
        .select('id, name, master_author, compliance_tier, status')
        .in('id', peerIds);
      (peerMods || []).forEach((pm: any) => {
        if (pm?.id) peerMap.set(String(pm.id), pm);
      });
    }
    setFamilyRelations(
      rows.map((r: any) => {
        const peerId =
          String(r.parent_id) === String(modId) ? String(r.child_id) : String(r.parent_id);
        return {
          ...r,
          peerId,
          peer: peerMap.get(peerId) || null,
        };
      })
    );
  };

  useEffect(() => {
    const q = familyLinkSearch.trim();
    if (!q || !selectedMod?.id) {
      setFamilyLinkResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      const isHash = /^[0-9a-f]{64}$/i.test(q);
      if (isHash) {
        const { data: mv } = await spokeOversightFrom('mod_versions')
          .select('mod_id, mods(id, name, master_author, compliance_tier)')
          .eq('dna_hash', q.toLowerCase())
          .maybeSingle();
        const modObj = mv?.mods ? (Array.isArray(mv.mods) ? mv.mods[0] : mv.mods) : null;
        setFamilyLinkResults(modObj && modObj.id !== selectedMod.id ? [modObj] : []);
      } else {
        const { escapePostgrestFilterValue } = await import('../utils/postgrestUtils');
        const safeQ = escapePostgrestFilterValue(q);
        if (!safeQ) {
          setFamilyLinkResults([]);
          return;
        }
        const { data } = await spokeOversightFrom('mods')
          .select('id, name, master_author, compliance_tier')
          .ilike('name', `%${safeQ}%`)
          .limit(8);
        setFamilyLinkResults((data || []).filter((m: any) => m.id !== selectedMod.id));
      }
    }, 280);
    return () => clearTimeout(timer);
  }, [familyLinkSearch, selectedMod?.id]);

  const handleAddTrackedHash = async () => {
    if (!selectedMod?.id) return;
    const cleanH = newTrackedHash.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/i.test(cleanH)) return;
    setIsMutatingFamily(true);
    try {
      const { data: existing } = await spokeOversightFrom('mod_versions')
        .select('id')
        .eq('dna_hash', cleanH)
        .maybeSingle();
      const { error } = await supabase.rpc('secure_upsert_cloud_file', {
        p_token: useStore.getState().session?.access_token || '',
        p_target: 'mod_versions',
        p_payload: {
          ...(existing?.id ? { id: existing.id } : {}),
          mod_id: selectedMod.id,
          dna_hash: cleanH,
          version_label: newTrackedLabel.trim() || 'companion',
        },
      });
      if (error) throw error;
      setNewTrackedHash('');
      setNewTrackedLabel('');
      await loadFamilyAndHashes(selectedMod.id);
    } catch (err: any) {
      setStatus(`${t('identities_failed_prefix', 'Failed:')} ${err?.message || String(err)}`);
    } finally {
      setIsMutatingFamily(false);
    }
  };

  const handleRemoveTrackedHash = async (versionId: string) => {
    if (!selectedMod?.id || !versionId) return;
    setIsMutatingFamily(true);
    try {
      await supabase.rpc('secure_delete_cloud_file', {
        p_token: useStore.getState().session?.access_token || '',
        p_target: 'mod_versions',
        p_id: versionId,
      });
      await loadFamilyAndHashes(selectedMod.id);
    } catch (err: any) {
      setStatus(`${t('identities_failed_prefix', 'Failed:')} ${err?.message || String(err)}`);
    } finally {
      setIsMutatingFamily(false);
    }
  };

  const handleLinkFamilyMod = async (peerMod: any) => {
    if (!selectedMod?.id || !peerMod?.id || peerMod.id === selectedMod.id) return;
    setIsMutatingFamily(true);
    try {
      await supabase
        .from('mod_relationships')
        .upsert(
          { parent_id: selectedMod.id, child_id: peerMod.id, relationship_type: familyRelType },
          { onConflict: 'parent_id,child_id' }
        );
      setFamilyLinkSearch('');
      setFamilyLinkResults([]);
      await loadFamilyAndHashes(selectedMod.id);
    } catch (err: any) {
      setStatus(`${t('identities_failed_prefix', 'Failed:')} ${err?.message || String(err)}`);
    } finally {
      setIsMutatingFamily(false);
    }
  };

  const handleUnlinkFamilyRel = async (relId: string) => {
    if (!selectedMod?.id || !relId) return;
    setIsMutatingFamily(true);
    try {
      await supabase.from('mod_relationships').delete().eq('id', relId);
      await loadFamilyAndHashes(selectedMod.id);
    } catch (err: any) {
      setStatus(`${t('identities_failed_prefix', 'Failed:')} ${err?.message || String(err)}`);
    } finally {
      setIsMutatingFamily(false);
    }
  };

  const cascadeFamilyComplianceUpdate = async (
    tierValue: number,
    statusValue: string,
    reasonValue: string
  ) => {
    if (!cascadeFamily || familyRelations.length === 0) return;
    const token = useStore.getState().session?.access_token || '';
    for (const rel of familyRelations) {
      if (!rel?.peerId || rel.peerId === selectedMod?.id) continue;
      await supabase.rpc('secure_upsert_cloud_file', {
        p_token: token,
        p_target: 'mods',
        p_payload: {
          id: rel.peerId,
          ...(rel.peer?.name ? { name: rel.peer.name } : {}),
          compliance_tier: tierValue,
          status: statusValue,
          status_reason: reasonValue,
        },
      });
    }
  };

  const loadLegalAndInfractions = async () => {
    try {
      const [queueRes, infRes] = await Promise.all([
        fetchDmcaQueueNotices().catch(() => null),
        fetchSpokeComplianceInfractions().catch(() => null),
      ]);
      if (queueRes) {
        setAllLegalNotices(queueRes.notices);
        setLegalGamesMap(queueRes.gamesMap);
        setLegalResolvedTargetsMap(queueRes.resolvedTargetsMap);
      }
      if (infRes) {
        setSpokeInfractions(infRes.infractions);
      }

      const token = useStore.getState().session?.access_token || '';
      const targetGameId = resolveActiveGatewayGameId();
      if (token && targetGameId) {
        const [{ data: appealsRes }, { data: reportActRes }] = await Promise.all([
          supabaseAuth.functions.invoke('game-gateway', {
            headers: { Authorization: `Bearer ${token}` },
            body: { game_id: String(targetGameId), action: 'list_spoke_compliance_appeals', payload: {} },
          }),
          supabaseAuth.functions.invoke('game-gateway', {
            headers: { Authorization: `Bearer ${token}` },
            body: { game_id: String(targetGameId), action: 'list_spoke_report_act_receipts', payload: {} },
          }),
        ]);
        if (Array.isArray(appealsRes?.appeals)) {
          const nextMap: Record<string, MasonComplianceAppealInfo> = {};
          for (const ap of appealsRes.appeals as MasonComplianceAppealInfo[]) {
            if (!ap?.target_mod_id) continue;
            if (!nextMap[ap.target_mod_id] || (ap.is_open && !nextMap[ap.target_mod_id].is_open)) {
              nextMap[ap.target_mod_id] = ap;
            }
          }
          setAppealsByModId(nextMap);
        }
        if (Array.isArray(reportActRes?.receipts)) {
          setReportActReceipts(reportActRes.receipts);
        }
      }
    } catch {
      // Optional gateway metadata
    }
  };

  const fetchMods = async () => {
    setLoading(true);
    const { data } = await spokeOversightFrom('mods')
      .select('id, name, master_author, compliance_tier, status, status_reason, mason_id, image_url')
      .in('compliance_tier', [1, 2, 3, 4, 5, 6])
      .order('compliance_tier', { ascending: false });

    if (data) {
      setMods(
        data.filter((m: any) => {
          const tier = Number(m?.compliance_tier || 0);
          return tier >= 1 && tier <= 6;
        })
      );
    }
    const { data: mData } = await fetchAllPaginated(() =>
      supabase.from('masons').select('id, name').order('name')
    );
    if (mData) setMasonsList(mData);

    await loadLegalAndInfractions();
    setLoading(false);
  };

  useEffect(() => {
    if (
      initialFilter === 'report_act' ||
      initialFilter === 'take_it_down' ||
      initialFilter === 'dmca' ||
      initialFilter === 'pending' ||
      initialFilter === 'confirmed' ||
      initialFilter === 'overview'
    ) {
      setFilterStatus(initialFilter);
    } else if (initialFilter === 'quarantined') {
      setFilterStatus('confirmed');
    }
  }, [initialFilter]);

  useEffect(() => {
    fetchMods();
    const onUpdated = () => {
      fetchMods();
    };
    window.addEventListener('sanctuary-compliance-updated', onUpdated);
    return () => window.removeEventListener('sanctuary-compliance-updated', onUpdated);
  }, []);

  const handleOpenPanel = (mod: any) => {
    setSelectedMod(mod);
    setEditTier(Number(mod.compliance_tier || 3));
    setEditReason('');
    setStatus('');
    setNewTrackedHash('');
    setNewTrackedLabel('');
    setFamilyLinkSearch('');
    setFamilyLinkResults([]);
    loadFamilyAndHashes(mod.id);
  };

  const handleClearFlag = async (e: React.MouseEvent, mod: any) => {
    e.stopPropagation();
    if (!editReason.trim()) {
      setStatus(t('identities_req_reason', 'Reason is required.'));
      return;
    }
    setIsSubmitting(true);
    setLoading(true);
    try {
      const { error } = await supabase.rpc('secure_upsert_cloud_file', {
        p_token: useStore.getState().session?.access_token || '',
        p_target: 'mods',
        p_payload: {
          id: mod.id,
          ...(mod.name ? { name: mod.name } : {}),
          compliance_tier: 0,
          status: 'verified',
          status_reason: editReason.trim(),
        },
      });
      if (error) throw error;
      await cascadeFamilyComplianceUpdate(0, 'verified', editReason.trim());
      await logArchitectAction(
        `Cleared compliance flag for artifact: ${mod.name}`,
        'mods',
        mod.name || mod.id,
        editReason.trim(),
        'Oversight Compliance',
        false,
        {
          compliance_tier: { from: mod.compliance_tier, to: 0 },
          status: { from: mod.status || 'flagged', to: 'verified' },
        }
      );
      setEditReason('');
      setSelectedMod(null);
      invalidateNexusCatalogCache({ dispatchEvent: true });
      fetchMods();
    } catch (err: any) {
      setStatus(`${t('identities_failed_prefix', 'Failed:')} ${err?.message || String(err)}`);
      setLoading(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  const escalateTargetToReportAct = async (targetId: string, notes: string) => {
    const token = useStore.getState().session?.access_token || '';
    const targetGameId = resolveActiveGatewayGameId();
    if (!token || !targetGameId) return;
    await supabaseAuth.functions.invoke('game-gateway', {
      headers: { Authorization: `Bearer ${token}` },
      body: {
        game_id: String(targetGameId),
        action: 'escalate_spoke_report_act',
        payload: {
          target_identifiers: [targetId],
          notes,
        },
      },
    });
  };

  const handleSetFlag = async (e: React.MouseEvent, mod: any) => {
    e.stopPropagation();
    if (!editReason.trim()) {
      setStatus(t('identities_req_reason', 'Reason is required.'));
      return;
    }
    const confirmedTier = Math.max(0, Math.min(8, Number(editTier ?? mod.compliance_tier ?? 3)));
    const confirmedStatus = confirmedTier >= 7 ? 'blacklisted' : 'verified';
    setIsSubmitting(true);
    setLoading(true);
    try {
      if (confirmedTier === 7) {
        await escalateTargetToReportAct(mod.id, editReason.trim());
      }
      const { error } = await supabase.rpc('secure_upsert_cloud_file', {
        p_token: useStore.getState().session?.access_token || '',
        p_target: 'mods',
        p_payload: {
          id: mod.id,
          ...(mod.name ? { name: mod.name } : {}),
          compliance_tier: confirmedTier,
          status: confirmedStatus,
          status_reason: editReason.trim(),
        },
      });
      if (error) throw error;
      await cascadeFamilyComplianceUpdate(confirmedTier, confirmedStatus, editReason.trim());
      await logArchitectAction(
        confirmedTier === 0
          ? `Cleared compliance flag for artifact: ${mod.name}`
          : `Confirmed compliance classification for artifact: ${mod.name} (Tier ${confirmedTier})`,
        'mods',
        mod.name || mod.id,
        editReason.trim(),
        'Oversight Compliance',
        false,
        {
          compliance_tier: { from: mod.compliance_tier, to: confirmedTier },
          status: { from: mod.status || 'pending', to: confirmedStatus },
        }
      );
      setEditReason('');
      setSelectedMod(null);
      invalidateNexusCatalogCache({ dispatchEvent: true });
      fetchMods();
    } catch (err: any) {
      setStatus(`${t('identities_failed_prefix', 'Failed:')} ${err?.message || String(err)}`);
      setLoading(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveTier = async () => {
    if (!selectedMod) return;
    if (!editReason.trim()) {
      setStatus(t('identities_req_reason', 'Reason is required when changing compliance tier.'));
      return;
    }

    setIsSubmitting(true);
    setStatus(t('identities_updating', 'Updating...'));
    try {
      const targetTier = Math.max(0, Math.min(8, Number(editTier ?? 0)));
      const nextStatus = targetTier >= 7 ? 'blacklisted' : 'verified';
      if (targetTier === 7) {
        await escalateTargetToReportAct(selectedMod.id, editReason.trim());
      }
      const { error } = await supabase.rpc('secure_upsert_cloud_file', {
        p_token: useStore.getState().session?.access_token || '',
        p_target: 'mods',
        p_payload: {
          id: selectedMod.id,
          ...(selectedMod.name ? { name: selectedMod.name } : {}),
          compliance_tier: targetTier,
          status: nextStatus,
          status_reason: editReason.trim(),
        },
      });
      if (error) throw error;
      await cascadeFamilyComplianceUpdate(targetTier, nextStatus, editReason.trim());

      await logArchitectAction(
        targetTier === 0
          ? `Cleared compliance flag for artifact: ${selectedMod.name}`
          : `Changed compliance tier from ${selectedMod.compliance_tier} to ${targetTier}`,
        'mods',
        selectedMod.name || selectedMod.id,
        editReason.trim() || 'Compliance Update',
        'Oversight Compliance',
        false,
        {
          compliance_tier: { from: selectedMod.compliance_tier, to: targetTier },
          status: { from: selectedMod.status, to: nextStatus },
        }
      );

      setStatus(t('identities_updated', 'Success'));
      setSelectedMod(null);
      invalidateNexusCatalogCache({ dispatchEvent: true });
      fetchMods();
    } catch (err: any) {
      setStatus(`${t('identities_failed_prefix', 'Failed:')} ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResolveAppealDirect = async (
    decision: 'clear_tier_0' | 'adjust_tier' | 'uphold_flag'
  ) => {
    if (!selectedMod) return;
    if (!editReason.trim()) {
      setStatus(t('identities_req_reason', 'Reason is required.'));
      return;
    }
    const token = useStore.getState().session?.access_token || '';
    const targetGameId = resolveActiveGatewayGameId();
    if (!token || !targetGameId) return;

    setIsSubmitting(true);
    setStatus(t('identities_updating', 'Updating...'));
    try {
      const nextTier =
        decision === 'clear_tier_0'
          ? 0
          : decision === 'adjust_tier'
            ? Math.max(0, Math.min(8, Number(editTier ?? selectedMod.compliance_tier ?? 3)))
            : Number(selectedMod.compliance_tier ?? 3);
      const { data: resData, error: invokeErr } = await supabaseAuth.functions.invoke(
        'game-gateway',
        {
          headers: { Authorization: `Bearer ${token}` },
          body: {
            game_id: targetGameId,
            action: 'resolve_spoke_compliance_appeal',
            payload: {
              mod_id: selectedMod.id,
              decision,
              next_tier: nextTier,
              resolution_note: editReason.trim(),
            },
          },
        }
      );
      if (invokeErr || resData?.error) {
        throw new Error(resData?.error || invokeErr?.message || 'Appeal resolution failed');
      }
      await cascadeFamilyComplianceUpdate(
        nextTier,
        nextTier >= 7 ? 'blacklisted' : 'verified',
        editReason.trim()
      );
      setEditReason('');
      setSelectedMod(null);
      invalidateNexusCatalogCache({ dispatchEvent: true });
      window.dispatchEvent(new CustomEvent('sanctuary-compliance-updated'));
      fetchMods();
    } catch (err: any) {
      setStatus(`${t('identities_failed_prefix', 'Failed:')} ${err?.message || String(err)}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDirectReportActEscalation = async () => {
    const tokens = escalateTargetInput
      .split(/[\r\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (tokens.length === 0 && !escalateUrlInput.trim()) return;

    const token = useStore.getState().session?.access_token || '';
    const targetGameId = resolveActiveGatewayGameId();
    if (!token || !targetGameId) return;

    setIsEscalatingReportAct(true);
    try {
      const { data, error } = await supabaseAuth.functions.invoke('game-gateway', {
        headers: { Authorization: `Bearer ${token}` },
        body: {
          game_id: String(targetGameId),
          action: 'escalate_spoke_report_act',
          payload: {
            report_category: escalateCategory,
            target_identifiers: tokens,
            work_url: escalateUrlInput.trim() || null,
            notes:
              escalateNotes.trim() ||
              'Emergency Spoke Oversight escalation to Tier 7 Federal REPORT Act (§ 2258A) 1-Year Preservation Vault.',
          },
        },
      });
      if (error || data?.error || data?.ok === false) {
        throw new Error(error?.message || data?.error || 'Failed to escalate to REPORT Act Vault');
      }
      useStore
        .getState()
        .pushStatus(
          t(
            'report_act_tier7_sealed_toast',
            'Emergency REPORT Act filing locked at Tier 7 and sealed in Keepers Core 1-Year Forensic Preservation Vault for NCMEC CyberTipline review.'
          ),
          'success'
        );
      setIsEscalateReportActOpen(false);
      setEscalateTargetInput('');
      setEscalateUrlInput('');
      setEscalateNotes('');
      invalidateNexusCatalogCache({ dispatchEvent: true });
      fetchMods();
    } catch (err: any) {
      useStore.getState().pushStatus(err?.message || String(err), 'error');
    } finally {
      setIsEscalatingReportAct(false);
    }
  };

  const isModPending = (m: any) =>
    ['under_review', 'pending', 'unverified'].includes(String(m?.status || '').toLowerCase());
  const isModConfirmed = (m: any) => !isModPending(m);

  const filteredMods = mods.filter((m) => {
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      String(m.name || '').toLowerCase().includes(q) ||
      String(m.master_author || '').toLowerCase().includes(q);
    const matchesTier = filterTier ? Number(m.compliance_tier) === filterTier : true;
    const matchesAppeal =
      appealFilter === 'appeals_open' ? Boolean(appealsByModId[m.id]?.is_open) : true;

    let matchesStatus = true;
    if (filterStatus === 'pending') {
      matchesStatus = isModPending(m);
    } else if (filterStatus === 'confirmed') {
      matchesStatus = isModConfirmed(m);
    }

    return matchesSearch && matchesTier && matchesAppeal && matchesStatus;
  });

  const getTierDetails = (tier: number) => {
    switch (tier) {
      case 1:
        return {
          label: t('tier_1_dmca_label', 'DMCA Copyright Hold — 17 U.S.C. § 512 (T1)'),
          color: 'text-[var(--warning)]',
        };
      case 2:
        return {
          label: t(
            'tier_2_take_it_down_label',
            'Federal TAKE IT DOWN Act — 48h NCII / AI Deepfake (T2)'
          ),
          color: 'text-[var(--danger)]',
        };
      case 3:
        return {
          label: t('tier_3_fcl_mature_label', 'FCL — Explicit / Mature Content (T3)'),
          color: 'text-[var(--warning)]',
        };
      case 4:
        return {
          label: t('tier_4_fcl_substance_label', 'FCL — Illicit / Substance (T4)'),
          color: 'text-[var(--warning)]',
        };
      case 5:
        return {
          label: t('tier_5_fcl_violence_label', 'FCL — Extreme Violence (T5)'),
          color: 'text-[var(--danger)]',
        };
      case 6:
        return {
          label: t('tier_6_fcl_taboo_label', 'FCL — Taboo / Prohibited (T6)'),
          color: 'text-[var(--danger)]',
        };
      case 7:
        return {
          label: t(
            'tier_7_report_act_label',
            'Federal REPORT Act — 18 U.S.C. § 2258A / 1-Yr NCMEC Vault (T7)'
          ),
          color: 'text-[var(--danger)]',
        };
      case 8:
        return {
          label: t('tier_8_malware_label', 'Confirmed Malware / Security Threat (T8)'),
          color: 'text-[var(--danger)]',
        };
      default:
        return {
          label: t('tier_0_label', 'Clean / Public Safe (T0)'),
          color: 'text-[var(--success)]',
        };
    }
  };

  const takeItDownNotices = useMemo(
    () =>
      filterDmcaNotices(allLegalNotices, {
        noticeTypeFilter: 'take_it_down_only',
        resolvedTargetsMap: legalResolvedTargetsMap,
        gamesMap: legalGamesMap,
      }),
    [allLegalNotices, legalGamesMap, legalResolvedTargetsMap]
  );

  const dmcaOnlyNotices = useMemo(
    () =>
      filterDmcaNotices(allLegalNotices, {
        noticeTypeFilter: 'dmca_only',
        resolvedTargetsMap: legalResolvedTargetsMap,
        gamesMap: legalGamesMap,
      }),
    [allLegalNotices, legalGamesMap, legalResolvedTargetsMap]
  );

  const takeItDownLanes = useMemo(
    () => partitionDmcaNoticesByLane(takeItDownNotices, t),
    [takeItDownNotices, t]
  );
  const dmcaOnlyLanes = useMemo(
    () => partitionDmcaNoticesByLane(dmcaOnlyNotices, t),
    [dmcaOnlyNotices, t]
  );

  const activeTakeItDownCount = takeItDownLanes.active.length;
  const dangerTakeItDownNotices = useMemo(
    () =>
      takeItDownLanes.active.filter(
        (n) => Boolean(n?.is_sla_overdue) || getNoticeActiveTimerInfo(n, t).isDangerWindow
      ),
    [takeItDownLanes.active, t]
  );

  const activeDmcaOnlyCount = dmcaOnlyLanes.active.length;
  const overdueDmcaOnlyNotices = useMemo(
    () =>
      dmcaOnlyLanes.active.filter(
        (n) => Boolean(n?.is_sla_overdue) || getNoticeActiveTimerInfo(n, t).isOverdue
      ),
    [dmcaOnlyLanes.active, t]
  );

  const activeReportActReceiptsCount = useMemo(
    () =>
      reportActReceipts.filter((r) =>
        ['PENDING_NCMEC_REPORT', 'NCMEC_REPORTED_PRESERVING', 'LAW_ENFORCEMENT_HOLD'].includes(
          String(r?.preservation_status || '').toUpperCase()
        )
      ).length,
    [reportActReceipts]
  );

  const openInfractions = useMemo(
    () => spokeInfractions.filter((inf) => inf.status !== 'resolved'),
    [spokeInfractions]
  );

  const pendingMods = useMemo(() => mods.filter(isModPending), [mods]);
  const confirmedMods = useMemo(() => mods.filter(isModConfirmed), [mods]);
  const pendingCount = pendingMods.length;
  const confirmedCount = confirmedMods.length;

  const hasDangerOverview =
    dangerTakeItDownNotices.length > 0 ||
    overdueDmcaOnlyNotices.length > 0 ||
    openInfractions.length > 0;

  const overviewIssueCount =
    activeTakeItDownCount +
    overdueDmcaOnlyNotices.length +
    openInfractions.length +
    pendingCount;

  const overviewTabMeta = formatOverviewTabMeta({
    issueCount: overviewIssueCount,
    fallbackNumber:
      activeTakeItDownCount +
      activeDmcaOnlyCount +
      pendingCount +
      confirmedCount,
    hasDanger: hasDangerOverview,
    t,
  });

  const tabs = [
    {
      id: 'overview',
      label: t('overview', 'Overview'),
      icon: overviewTabMeta.icon,
      number: overviewTabMeta.number,
      colorClass: overviewTabMeta.colorClass,
    },
    {
      id: 'report_act',
      label: t('report_act_tab_short', 'Report Act'),
      icon: t('icon_gpp_bad', 'gpp_bad'),
      number: activeReportActReceiptsCount.toString(),
      colorClass:
        activeReportActReceiptsCount > 0 ? 'text-[var(--danger)]' : 'text-[var(--subtext)]',
    },
    {
      id: 'take_it_down',
      label: t('take_it_down_tab_short', 'Take It Down'),
      icon: t('icon_policy', 'policy'),
      number: activeTakeItDownCount.toString(),
      colorClass:
        dangerTakeItDownNotices.length > 0
          ? 'text-[var(--danger)]'
          : activeTakeItDownCount > 0
            ? 'text-[var(--warning)]'
            : 'text-[var(--success)]',
    },
    {
      id: 'dmca',
      label: t('dmca_short_tab', 'DMCA'),
      icon: t('icon_copyright', 'copyright'),
      number: activeDmcaOnlyCount.toString(),
      colorClass:
        overdueDmcaOnlyNotices.length > 0
          ? 'text-[var(--danger)]'
          : activeDmcaOnlyCount > 0
            ? 'text-[var(--warning)]'
            : 'text-[var(--success)]',
    },
    {
      id: 'pending',
      label: t('pending', 'Pending'),
      icon: t('icon_schedule', 'schedule'),
      number: pendingCount.toString(),
      colorClass: pendingCount > 0 ? 'text-[var(--warning)]' : 'text-[var(--success)]',
    },
    {
      id: 'confirmed',
      label: t('status_dd_confirmed', 'Confirmed'),
      icon: t('icon_verified', 'verified'),
      number: confirmedCount.toString(),
      colorClass: 'text-[var(--success)]',
    },
  ];

  const renderModCard = (mod: any) => {
    const td = getTierDetails(mod.compliance_tier);
    const pending = isModPending(mod);
    const modAppeal = appealsByModId[mod.id];
    const hasOpenAppeal = Boolean(modAppeal?.is_open);
    const statusLabel = pending ? t('pending', 'Pending') : t('status_dd_confirmed', 'Confirmed');
    const statusIcon = pending ? t('icon_schedule', 'schedule') : t('icon_verified', 'verified');
    const statusIconColor = pending ? 'text-[var(--warning)]' : 'text-[var(--success)]';

    return (
      <UniversalCard
        key={mod.id}
        onClick={() => handleOpenPanel(mod)}
        onContextMenu={(e) => {
          openSanctuaryContextMenu(e, [
            {
              label: t('btn_review', 'Review'),
              icon: t('icon_policy', 'policy'),
              onClick: () => handleOpenPanel(mod),
            },
            {
              label: t('edit_metadata', 'Edit Metadata'),
              icon: t('icon_edit', 'edit'),
              onClick: () => setMetadataMod(mod),
            },
            {
              divider: true,
              label: t('copy_title', 'Copy Title'),
              icon: t('icon_content_copy', 'content_copy'),
              onClick: () => navigator.clipboard?.writeText(mod.name || ''),
            },
          ]);
        }}
        layout="vertical"
        icon={t('icon_policy', 'policy')}
        customIcon={
          <DynamicArtifactPreviewBanner
            data={mod}
            icon={t('icon_policy', 'policy')}
            heightClass="h-full"
          />
        }
        title={mod.name}
        subtitle={`${t('by_prefix', 'By')} ${mod.master_author || t('unknown_mason', 'Unknown {Mason}')}`}
        imageOverlay={
          <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
            <div className={VAULT_CHIP_CLASS}>
              <span className={`material-symbols-outlined !text-[12px] ${td.color}`}>
                {t('icon_policy', 'policy')}
              </span>
              <span>{td.label}</span>
            </div>
          </div>
        }
        badges={
          <>
            {hasOpenAppeal && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t('icon_rate_review', 'rate_review')}
                </span>
                <span className="text-[var(--accent)]">
                  {t('comp_appeal_filed_badge', 'Appeal Filed')}
                </span>
              </div>
            )}
            <div className={VAULT_CHIP_CLASS}>
              <span className={`material-symbols-outlined !text-[12px] ${statusIconColor}`}>
                {statusIcon}
              </span>
              <span>{statusLabel}</span>
            </div>
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                {t('icon_fingerprint', 'fingerprint')}
              </span>
              <span>{mod.id.substring(0, 8)}</span>
            </div>
          </>
        }
        footer={
          <div className="flex justify-between items-center w-full">
            <span className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest flex items-center gap-1.5 truncate pr-2">
              {td.label}
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
              {t('btn_review', 'Review')} <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      />
    );
  };

  const renderOverview = () => {
    const openAppealsMods = mods.filter((m) => Boolean(appealsByModId[m.id]?.is_open));
    const hasNeedsAttention =
      activeTakeItDownCount > 0 ||
      overdueDmcaOnlyNotices.length > 0 ||
      openInfractions.length > 0 ||
      openAppealsMods.length > 0 ||
      pendingMods.length > 0;

    return (
      <CommandScreenBody>
        <CommandScreenMain>
          {hasNeedsAttention && (
            <section className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                icon={t('icon_notification_important', 'notification_important')}
                iconColorClass={
                  hasDangerOverview ? 'text-[var(--danger)]' : 'text-[var(--warning)]'
                }
                title={t('spoke_overview_needs_attention', 'Needs Attention')}
                subtitle={t(
                  'comp_spoke_needs_attention_sub',
                  '48-hour TAKE IT DOWN notices, overdue DMCA SLAs, Keepers compliance warnings, and pending FCL reviews'
                )}
              />
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
                {openInfractions.length > 0 && (
                  <UniversalCard
                    key="spoke_open_infractions"
                    layout="vertical"
                    statusColor="danger"
                    icon={t('icon_campaign', 'campaign')}
                    title={t('spoke_active_infractions_title', 'Keepers SLA Standing & Directives')}
                    subtitle={`${openInfractions.length} ${t('status_active', 'Active')} • ${openInfractions[0]?.title || ''}`}
                    onClick={() =>
                      setFilterStatus(
                        openInfractions.some(
                          (i) => i.infraction_type === 'take_it_down_36h_auto_purge'
                        )
                          ? 'take_it_down'
                          : 'dmca'
                      )
                    }
                    imageOverlay={
                      <span className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                          {formatInfractionSeverityMeta(openInfractions[0]?.severity, t).iconName}
                        </span>
                        <span className="text-[var(--danger)]">
                          {formatInfractionSeverityMeta(openInfractions[0]?.severity, t).label}
                        </span>
                      </span>
                    }
                    footer={
                      <div className="flex items-center justify-between w-full">
                        <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 truncate">
                          {formatSanctuaryDate(openInfractions[0]?.created_at, dateFormat)}
                        </span>
                        <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--danger)] uppercase tracking-widest transition-all flex items-center gap-1 shrink-0">
                          {t('btn_review', 'Review')} <span className="text-base leading-none">&rarr;</span>
                        </span>
                      </div>
                    }
                  >
                    <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed">
                      {openInfractions[0]?.reason}
                    </p>
                  </UniversalCard>
                )}

                {takeItDownLanes.active.slice(0, 2).map((notice) => (
                  <DmcaNoticeCard
                    key={`tid-attn-${notice.id}`}
                    notice={notice}
                    resolvedTargetsMap={legalResolvedTargetsMap}
                    gamesMap={legalGamesMap}
                    onSelect={setSelectedOverviewNotice}
                  />
                ))}

                {overdueDmcaOnlyNotices.slice(0, 2).map((notice) => (
                  <DmcaNoticeCard
                    key={`dmca-attn-${notice.id}`}
                    notice={notice}
                    resolvedTargetsMap={legalResolvedTargetsMap}
                    gamesMap={legalGamesMap}
                    onSelect={setSelectedOverviewNotice}
                  />
                ))}

                {[...openAppealsMods, ...pendingMods.filter((m) => !appealsByModId[m.id]?.is_open)]
                  .slice(0, 2)
                  .map(renderModCard)}
              </div>
            </section>
          )}

          {/* Domain Row 1: Federal TAKE IT DOWN Act (48h NCII / AI Deepfake • Tier 2) */}
          <section className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t('icon_policy', 'policy')}
              iconColorClass={
                dangerTakeItDownNotices.length > 0
                  ? 'text-[var(--danger)]'
                  : 'text-[var(--warning)]'
              }
              title={t('take_it_down_section_title', 'Take It Down Act • 48h FTC Watch')}
              subtitle={t(
                'take_it_down_section_sub',
                '47 U.S.C. § 223a • Tier 2 Soft-Hide, Duplicate SHA-256 Scrub & Hour-36 Safeguard'
              )}
              onJump={() => setFilterStatus('take_it_down')}
              jumpTooltip={t('take_it_down_tab_short', 'Take It Down')}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
              <LiquidGlassAlertCard
                isAlertCard={true}
                tintedBorder={true}
                icon={t('icon_policy', 'policy')}
                accentVar={
                  dangerTakeItDownNotices.length > 0 ? 'var(--danger)' : 'var(--warning)'
                }
                iconColorClass={
                  dangerTakeItDownNotices.length > 0
                    ? 'text-[var(--danger)]'
                    : 'text-[var(--warning)]'
                }
                badgeIcon={t('icon_alarm', 'alarm')}
                badgeLabel={
                  dangerTakeItDownNotices.length > 0
                    ? `${dangerTakeItDownNotices.length} ${t('take_it_down_status_final_12h', 'Final 12h / Overdue')}`
                    : `${activeTakeItDownCount} ${t('status_active', 'Active')}`
                }
                overline="47 U.S.C. § 223a • Tier 2"
                title={t('take_it_down_lead_title', '48-Hour NCII & AI Deepfake Queue')}
                description={t(
                  'take_it_down_lead_desc',
                  'Timers turn red inside the final 12 hours (~$53,088 FTC breach risk). Keepers Core auto-purges duplicate SHA-256 hashes at Hour 36 if untouched.'
                )}
                actionLabel={t('take_it_down_open_tab_btn', 'Open Take It Down Queue')}
                actionIcon={t('icon_arrow_forward', 'arrow_forward')}
                actionVariant={dangerTakeItDownNotices.length > 0 ? 'danger' : 'glass'}
                onAction={() => setFilterStatus('take_it_down')}
                onClick={() => setFilterStatus('take_it_down')}
              />
              {takeItDownLanes.active.slice(0, 2).map((notice) => (
                <DmcaNoticeCard
                  key={`tid-row-${notice.id}`}
                  notice={notice}
                  resolvedTargetsMap={legalResolvedTargetsMap}
                  gamesMap={legalGamesMap}
                  onSelect={setSelectedOverviewNotice}
                />
              ))}
            </div>
          </section>

          {/* Domain Row 2: DMCA Safe Harbor & Counter Windows (Tier 1) */}
          <section className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t('icon_copyright', 'copyright')}
              iconColorClass={
                overdueDmcaOnlyNotices.length > 0
                  ? 'text-[var(--danger)]'
                  : 'text-[var(--warning)]'
              }
              title={t('dmca_section_title', 'DMCA Safe Harbor & Counter Windows')}
              subtitle={t(
                'dmca_section_sub',
                '17 U.S.C. § 512 • Tier 1 Soft-Hide, Claimant Authority Verification & 10–14d Counter-Notices'
              )}
              onJump={() => setFilterStatus('dmca')}
              jumpTooltip={t('dmca_short_tab', 'DMCA')}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
              <DmcaLaneLeadCard
                lane="urgent"
                count={dmcaOnlyLanes.urgent.length}
                overdueCount={overdueDmcaOnlyNotices.length}
                onClick={() => setFilterStatus('dmca')}
              />
              {dmcaOnlyLanes.active.slice(0, 2).map((notice) => (
                <DmcaNoticeCard
                  key={`dmca-row-${notice.id}`}
                  notice={notice}
                  resolvedTargetsMap={legalResolvedTargetsMap}
                  gamesMap={legalGamesMap}
                  onSelect={setSelectedOverviewNotice}
                />
              ))}
            </div>
          </section>

          {/* Domain Row 3: Pending FCL Reviews */}
          <section className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t('icon_schedule', 'schedule')}
              iconColorClass="text-[var(--warning)]"
              title={t('recent_pending', 'Recent Pending')}
              subtitle={t(
                'comp_pending_section_sub',
                'Newly flagged {mods} awaiting FCL tier verification (Tiers 3–6) and {Mason} appeal review.'
              )}
              onJump={() => setFilterStatus('pending')}
              jumpTooltip={t('pending', 'Pending')}
            />
            {pendingMods.length === 0 ? (
              <EmptyState
                icon={t('icon_policy', 'policy')}
                title={t('comp_no_alerts', 'No Pending Flags')}
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
                {pendingMods.slice(0, 3).map(renderModCard)}
              </div>
            )}
          </section>

          {/* Domain Row 4: Confirmed FCL & Statutory Holds */}
          <section className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t('icon_verified', 'verified')}
              iconColorClass="text-[var(--success)]"
              title={t('status_dd_confirmed', 'Confirmed')}
              subtitle={t(
                'comp_confirmed_section_sub',
                'Verified compliance classifications and enforced safety tiers across the catalog.'
              )}
              onJump={() => setFilterStatus('confirmed')}
              jumpTooltip={t('status_dd_confirmed', 'Confirmed')}
            />
            {confirmedMods.length === 0 ? (
              <EmptyState
                icon={t('icon_verified', 'verified')}
                title={t('comp_no_alerts', 'No Confirmed Holds')}
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
                {confirmedMods.slice(0, 3).map(renderModCard)}
              </div>
            )}
          </section>
        </CommandScreenMain>

        <CommandScreenSidebar
          title={t('command_operations', 'Command Operations')}
          icon={t('icon_bolt', 'bolt')}
        >
          {onOpenManualFlag && (
            <CommandScreenQuickLink
              icon={t('icon_flag', 'flag')}
              iconColorClass="text-[var(--warning)]"
              title={t('comp_btn_manual_flag', 'Manual Flag')}
              subtitle={t('comp_qa_manual_flag_sub', 'Classify a {mod} or DNA hash by compliance tier.')}
              onClick={() => onOpenManualFlag('')}
            />
          )}
          <CommandScreenQuickLink
            icon={t('icon_gpp_bad', 'gpp_bad')}
            iconColorClass="text-[var(--danger)]"
            isAlert={activeReportActReceiptsCount > 0}
            title={t('report_act_qa_escalate_title', 'REPORT Act Emergency (Tier 7)')}
            subtitle={t('report_act_qa_escalate_sub', 'Zero tip-off 1-year NCMEC capsule escalation')}
            onClick={() => setIsEscalateReportActOpen(true)}
          />
          <CommandScreenQuickLink
            icon={t('icon_policy', 'policy')}
            isAlert={dangerTakeItDownNotices.length > 0}
            iconColorClass="text-[var(--warning)]"
            title={t('take_it_down_tab_short', 'Take It Down')}
            subtitle={`${activeTakeItDownCount} ${t('status_active', 'Active')} • 48h § 223a SLA`}
            onClick={() => setFilterStatus('take_it_down')}
          />
          <CommandScreenQuickLink
            icon={t('icon_copyright', 'copyright')}
            isAlert={overdueDmcaOnlyNotices.length > 0}
            iconColorClass="text-[var(--warning)]"
            title={t('dmca_short_tab', 'DMCA')}
            subtitle={`${activeDmcaOnlyCount} ${t('status_active', 'Active')} • § 512 Safe Harbor`}
            onClick={() => setFilterStatus('dmca')}
          />
          <CommandScreenQuickLink
            icon={t('icon_schedule', 'schedule')}
            iconColorClass="text-[var(--accent)]"
            title={t('comp_qa_pending', 'Pending Review Queue')}
            subtitle={`${pendingCount} ${t('pending', 'Pending')} • ${confirmedCount} ${t('status_dd_confirmed', 'Confirmed')}`}
            onClick={() => setFilterStatus('pending')}
          />
        </CommandScreenSidebar>
      </CommandScreenBody>
    );
  };

  const renderReportActTab = () => {
    const q = search.trim().toLowerCase();
    const visibleReceipts = reportActReceipts.filter((rec) => {
      if (!q) return true;
      return [rec.id, rec.report_category, rec.preservation_status, rec.ncmec_report_id]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });

    return (
      <div className="flex flex-col gap-8 pb-16 w-full">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t('icon_gpp_bad', 'gpp_bad')}
            accentVar="var(--danger)"
            iconColorClass="text-[var(--danger)]"
            badgeIcon={t('icon_shield_lock', 'shield_lock')}
            badgeLabel={t('report_act_tipoff_suppressed', 'Zero Tip-Off Enforced')}
            overline="18 U.S.C. §§ 2258A–2258C • Tier 7"
            title={t('report_act_rapid_escalate_card_title', 'Escalate Target to 1-Year NCMEC Vault')}
            description={t(
              'report_act_spoke_lead_card_desc',
              'Immediately quarantine CSAM or child-exploitation records at Tier 7, strip public {Blueprints}, and seal commingled forensic metadata in Keepers Core. Never contact or tip off the uploader.'
            )}
            actionLabel={t('report_act_open_escalate_drawer_btn', 'New Tier 7 Escalation')}
            actionIcon={t('icon_gavel', 'gavel')}
            actionVariant="danger"
            onAction={() => setIsEscalateReportActOpen(true)}
            onClick={() => setIsEscalateReportActOpen(true)}
          />

          {visibleReceipts.map((rec: any) => {
            const stMeta = getReportActStatusMeta(rec.preservation_status, t);
            const catLabel = getReportActCategoryLabel(rec.report_category, t);
            const shortRef = `#${String(rec.id || '').slice(0, 8)}`;
            return (
              <UniversalCard
                key={rec.id}
                layout="vertical"
                statusColor={stMeta.color}
                icon={stMeta.iconName}
                bannerTopLabel={t('tier_7_report_act_short', 'Tier 7 • REPORT Act')}
                bannerTopRightLabel={
                  rec.ncmec_report_id ? `NCMEC #${rec.ncmec_report_id}` : shortRef
                }
                bannerBottomLabel={t('keepers_title', 'Keepers Core')}
                title={`${catLabel} ${shortRef}`}
                subtitle={
                  <span className="no-text-case text-[11px]">
                    {`${rec.preserved_hash_count || 0} SHA-256 • ${rec.target_count || 0} ${t('term_mods', '{Mods}')} • ${t('report_act_tipoff_suppressed', 'Zero Tip-Off Enforced')}`}
                  </span>
                }
                imageOverlay={
                  <span className={VAULT_CHIP_CLASS}>
                    <span className={`material-symbols-outlined !text-[12px] ${stMeta.iconColorClass}`}>
                      {stMeta.iconName}
                    </span>
                    <span className={stMeta.iconColorClass}>{stMeta.label}</span>
                  </span>
                }
                footer={
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="text-[10px] font-bold text-[var(--subtext)] opacity-75">
                      {`${t('report_act_preserve_until_short', 'Hold Until')} ${formatSanctuaryDate(rec.preserve_until, dateFormat)}`}
                    </span>
                    <span className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest">
                      {t('report_act_keepers_sealed_badge', 'Sealed in Keepers Core')}
                    </span>
                  </div>
                }
              />
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <ElevatedHubLayout
      headerTitle={t('hub_compliance', 'Compliance Oversight')}
      headerSubtitle={t(
        'hub_compliance_subtitle',
        'Manage and review system compliance and {mod} safety'
      )}
      headerIcon={t('icon_gavel', 'gavel')}
      headerIconColorClass="text-[var(--danger)]"
      search={search}
      onSearchChange={setSearch}
      searchPlaceholder={t('search_ph', 'Search {mods}...')}
      hideSearch={filterStatus === 'overview'}
      activeTab={filterStatus}
      onTabChange={(id) => setFilterStatus(id as SpokeComplianceTabId)}
      tabs={tabs}
      primaryPopover={
        filterStatus === 'dmca' || filterStatus === 'take_it_down'
          ? {
              icon: t('icon_tune', 'tune'),
              label: t('filters', 'Filters'),
              content: (
                <div className="flex flex-col w-[300px] p-4 text-left">
                  <div className="flex flex-col w-full gap-2">
                    <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1 flex items-center gap-2">
                      {t('status', 'Status')}
                    </div>
                    <CustomDropdown
                      flat={true}
                      variant="pill"
                      value={dmcaActivityFilter}
                      onChange={(v: any[]) => setDmcaActivityFilter((v[0] as any) || 'all')}
                      options={[
                        { id: 'all', label: t('dmca_filter_all_notices', 'All Notices') },
                        { id: 'active', label: t('dmca_filter_active_only', 'Active Only') },
                        { id: 'settled', label: t('dmca_filter_settled_only', 'Settled Only') },
                      ]}
                      disableTint={true}
                    />
                  </div>
                </div>
              ),
            }
          : filterStatus === 'pending' || filterStatus === 'confirmed'
            ? {
                icon: t('icon_tune', 'tune'),
                label: t('filters', 'Filters'),
                content: (
                  <div className="flex flex-col w-[300px] p-4 text-left gap-4">
                    <div className="flex flex-col w-full">
                      <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 mb-2.5 px-1 flex items-center gap-2">
                        {t('compliance_tier', 'Compliance Tier')}
                      </div>
                      <CustomDropdown
                        flat={true}
                        variant="pill"
                        value={filterTier === null ? 'all' : filterTier}
                        onChange={(v: any[]) =>
                          setFilterTier(v[0] === 'all' ? null : Number(v[0]))
                        }
                        options={[
                          { id: 'all', label: t('comp_filter_all_alerts', 'All Alerts') },
                          { id: 1, label: getTierDetails(1).label },
                          { id: 2, label: getTierDetails(2).label },
                          { id: 3, label: getTierDetails(3).label },
                          { id: 4, label: getTierDetails(4).label },
                          { id: 5, label: getTierDetails(5).label },
                          { id: 6, label: getTierDetails(6).label },
                        ]}
                      />
                    </div>
                    <div className="flex flex-col w-full">
                      <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 mb-2.5 px-1 flex items-center gap-2">
                        {t('comp_appeal_status_label', 'Appeal Status')}
                      </div>
                      <CustomDropdown
                        flat={true}
                        variant="pill"
                        value={appealFilter}
                        onChange={(v: any[]) => setAppealFilter((v[0] as any) || 'all')}
                        options={[
                          { id: 'all', label: t('all', 'All') },
                          {
                            id: 'appeals_open',
                            label: t('comp_filter_open_appeals', 'Open {Mason} Appeals'),
                          },
                        ]}
                      />
                    </div>
                  </div>
                ),
              }
            : undefined
      }
      actions={[
        {
          id: 'escalate_report_act',
          icon: t('icon_gpp_bad', 'gpp_bad') as string,
          label: t('report_act_open_escalate_drawer_btn', 'Tier 7 Escalation') as string,
          onClick: () => setIsEscalateReportActOpen(true),
        },
        ...(onOpenManualFlag
          ? [
              {
                id: 'manual_flag',
                icon: t('icon_flag', 'flag') as string,
                label: t('comp_btn_manual_flag', 'Manual Flag') as string,
                onClick: () => onOpenManualFlag(''),
              },
            ]
          : []),
      ]}
    >
      {filterStatus === 'take_it_down' ? (
        <DmcaOversightQueueSection
          searchQuery={search}
          noticeTypeFilter="take_it_down_only"
          activityFilter={dmcaActivityFilter}
          onTriageCompleted={fetchMods}
        />
      ) : filterStatus === 'dmca' ? (
        <DmcaOversightQueueSection
          searchQuery={search}
          noticeTypeFilter="dmca_only"
          activityFilter={dmcaActivityFilter}
          onTriageCompleted={fetchMods}
        />
      ) : filterStatus === 'report_act' ? (
        renderReportActTab()
      ) : loading ? (
        <EmptyState icon={t('icon_sync', 'sync')} title={t('comp_scanning', 'Scanning...')} />
      ) : filterStatus === 'overview' ? (
        renderOverview()
      ) : (
        <HubListGrid
          isEmpty={filteredMods.length === 0}
          emptyIcon={t('icon_warning_amber', 'warning_amber')}
          emptyTitle={t('comp_no_alerts', 'No Alerts')}
        >
          {filteredMods.map(renderModCard)}
        </HubListGrid>
      )}

      {/* Overview Notice Review Drawer */}
      <DmcaNoticeReviewSidePanel
        notice={selectedOverviewNotice}
        isOpen={Boolean(selectedOverviewNotice)}
        onClose={() => setSelectedOverviewNotice(null)}
        resolvedTargetsMap={legalResolvedTargetsMap}
        gamesMap={legalGamesMap}
        isKeepersView={false}
        onRefresh={loadLegalAndInfractions}
        onTriageCompleted={fetchMods}
      />

      {/* Emergency Tier 7 REPORT Act Escalation Drawer */}
      <SidePanel
        isOpen={isEscalateReportActOpen}
        onClose={() => setIsEscalateReportActOpen(false)}
        title={t('report_act_escalate_drawer_title', 'Emergency Federal REPORT Act Escalation')}
        subtitle={t(
          'report_act_escalate_drawer_sub',
          '18 U.S.C. § 2258A • Tier 7 Lockdown & Keepers Core 1-Year Preservation'
        )}
        icon={t('icon_gpp_bad', 'gpp_bad')}
        iconColorClass="text-[var(--danger)]"
        widthClass="w-[92vw] md:w-[680px]"
      >
        <div className="flex flex-col gap-4 mt-2 pb-8">
          <SidePanelHeroCard
            icon={t('icon_shield_lock', 'shield_lock')}
            overline="18 U.S.C. §§ 2258A–2258C • Tier 7"
            title={t(
              'report_act_rapid_escalate_card_title',
              'Escalate Target to 1-Year NCMEC Vault'
            )}
            description={t(
              'report_act_spoke_zero_tipoff_body',
              'Immediately quarantines matching records at Tier 7, strips public {Blueprints}, suppresses all uploader notifications (zero tip-off), and seals a 1-year encrypted forensic capsule on Keepers Core.'
            )}
            variant="danger"
          />

          <UniversalGroup
            title={t('dmca_form_sec_target', 'Target Scope & Content')}
            icon={t('icon_fingerprint', 'fingerprint')}
          >
            <div className="flex flex-col gap-1.5">
              <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1">
                {t('report_act_category_label', 'Statutory Violation Category')}
              </label>
              <CustomDropdown
                disableTint={true}
                value={escalateCategory}
                onChange={(vals: string[]) => setEscalateCategory(vals[0] || 'csam_2258a')}
                options={[
                  {
                    id: 'csam_2258a',
                    label: t(
                      'report_act_cat_csam',
                      'CSAM / Child Sexual Exploitation (18 U.S.C. § 2258A)'
                    ),
                  },
                  {
                    id: 'child_trafficking',
                    label: t(
                      'report_act_cat_trafficking',
                      'Child Sex Trafficking (REPORT Act / 18 U.S.C. § 1591)'
                    ),
                  },
                  {
                    id: 'minor_enticement_coercion',
                    label: t(
                      'report_act_cat_enticement',
                      'Online Enticement or Coercion of a Minor (18 U.S.C. § 2422(b))'
                    ),
                  },
                  {
                    id: 'fosta_sesta',
                    label: t(
                      'report_act_cat_fosta',
                      'Sex Trafficking Facilitation (FOSTA-SESTA / 18 U.S.C. § 2421A)'
                    ),
                  },
                ]}
              />
            </div>

            <UniversalTextArea
              label={`${t('dmca_manual_url_id_label', 'Direct URL, SHA-256 Hash, UUID, or {Blueprint} Code')} *`}
              value={escalateTargetInput}
              onChange={setEscalateTargetInput}
              rows={2}
              className="font-mono no-text-case"
              placeholder={t(
                'dmca_manual_url_id_ph',
                'Paste a direct https:// link, 64-character SHA-256 hash, UUID, or {Blueprint} code...'
              )}
            />

            <UniversalInput
              label={t('report_act_url_label', 'Exact External / Target URL (Optional)')}
              value={escalateUrlInput}
              onChange={setEscalateUrlInput}
              className="no-text-case"
              placeholder="https://..."
            />

            <ComplianceQuickTemplatePicker
              templates={getReportActCustodyTemplates(t)}
              currentValue={escalateNotes}
              onSelect={setEscalateNotes}
            />

            <UniversalTextArea
              label={t('report_act_desc_label', 'Factual Description of Apparent Violation')}
              value={escalateNotes}
              onChange={setEscalateNotes}
              rows={3}
              className="no-text-case"
              placeholder={t(
                'report_act_desc_ph',
                'Provide factual details (record title, external URL path, or context) without uploading or reproducing illegal imagery...'
              )}
            />

            <ActionButton
              variant="danger"
              className="w-full justify-center"
              icon={
                isEscalatingReportAct ? t('icon_sync', 'sync') : t('icon_gpp_bad', 'gpp_bad')
              }
              disabled={
                isEscalatingReportAct ||
                (!escalateTargetInput.trim() && !escalateUrlInput.trim())
              }
              onClick={handleDirectReportActEscalation}
              label={
                isEscalatingReportAct
                  ? t('submitting', 'Submitting...')
                  : t(
                      'dmca_keeper_emergency_report_act_t7_btn',
                      'Emergency Tier 7 Lockdown — Seal 1-Year REPORT Act Capsule (§ 2258A)'
                    )
              }
            />
          </UniversalGroup>
        </div>
      </SidePanel>

      {/* Compliance Enforcement Drawer */}
      <SidePanel
        isOpen={!!selectedMod}
        onClose={() => setSelectedMod(null)}
        title={t('comp_edit_tier', 'Compliance Enforcement')}
        icon={t('icon_policy', 'policy')}
        iconColorClass="text-[var(--danger)]"
        subtitle={
          selectedMod
            ? `${t('lbl_uuid', 'UUID')}: ${selectedMod.id}`
            : t('hub_compliance_subtitle', 'Manage and review system compliance and {mod} safety')
        }
        widthClass="w-[90vw] md:w-[680px]"
        headerActions={
          <PanelHeaderGroup>
            {isModPending(selectedMod) ? (
              <>
                <PanelHeaderButton
                  icon={t('icon_check_circle', 'check_circle')}
                  tooltip={t('btn_clear_flag', 'Clear Flag (Tier 0)')}
                  variant="success"
                  disabled={isSubmitting || !editReason.trim()}
                  onClick={(e: React.MouseEvent) => {
                    e.preventDefault();
                    handleClearFlag(e, selectedMod);
                  }}
                />
                <PanelHeaderButton
                  icon={t('icon_verified', 'verified')}
                  tooltip={t('btn_confirm_compliance', 'Confirm Compliance Tier')}
                  variant="accent"
                  disabled={isSubmitting || !editReason.trim()}
                  onClick={(e: React.MouseEvent) => {
                    e.preventDefault();
                    handleSetFlag(e, selectedMod);
                  }}
                />
              </>
            ) : (
              <PanelHeaderButton
                icon={t('icon_save', 'save')}
                tooltip={
                  isSubmitting
                    ? t('identities_updating', 'Updating...')
                    : t('ui_btn_commit', 'Commit')
                }
                variant="accent"
                disabled={isSubmitting || !editReason.trim()}
                onClick={() => handleSaveTier()}
              />
            )}
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={t('icon_policy', 'policy')}
            overline={t('hub_compliance', 'Compliance Oversight')}
            title={selectedMod?.name || t('comp_edit_tier', 'Compliance Enforcement')}
            description={t(
              'hub_compliance_subtitle',
              'Manage and review system compliance and {mod} safety'
            )}
            badge={getTierDetails(editTier).label}
            badgeIcon={t('icon_policy', 'policy')}
            variant={editTier >= 5 || editTier === 2 ? 'danger' : editTier >= 1 ? 'warning' : 'success'}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <StatBox
                label={t('mason', '{Mason}')}
                value={selectedMod?.master_author || t('unknown_mason', 'Unknown {Mason}')}
                icon={t('icon_person', 'person')}
                iconColorClass="text-[var(--accent)]"
              />
              <StatBox
                label={t('status', 'Status')}
                value={
                  isModPending(selectedMod)
                    ? t('pending', 'Pending')
                    : t('status_dd_confirmed', 'Confirmed')
                }
                icon={
                  isModPending(selectedMod)
                    ? t('icon_schedule', 'schedule')
                    : t('icon_verified', 'verified')
                }
                iconColorClass={
                  isModPending(selectedMod) ? 'text-[var(--warning)]' : 'text-[var(--success)]'
                }
              />
            </div>
            <div className="flex items-center justify-end pt-1">
              <ActionButton
                variant="glass"
                icon={t('icon_edit', 'edit')}
                label={t('ui_edit_metadata', 'Edit Metadata')}
                onClick={() => setMetadataMod(selectedMod)}
              />
            </div>
          </SidePanelHeroCard>

          {status && (
            <div className="glass-panel p-3.5 rounded-2xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-center w-full">
              <p
                className={`text-[10px] font-black uppercase tracking-widest m-0 ${
                  status.includes('Failed') || status.includes('required')
                    ? 'text-[var(--danger)]'
                    : 'text-[var(--accent)]'
                }`}
              >
                {status}
              </p>
            </div>
          )}

          <SidePanelTitleInput
            value={selectedMod?.name || ''}
            readOnly
            label={t('label_modname', '{Mod} Name')}
            subtitle={`${t('lbl_uuid', 'UUID')}: ${selectedMod?.id || ''}`}
          />

          {selectedMod?.status_reason && (
            <UniversalGroup
              title={t('report_reason', 'Reported / Flagged Context')}
              icon={t('icon_report', 'report')}
            >
              <p className="text-xs font-bold text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words m-0">
                {selectedMod.status_reason}
              </p>
            </UniversalGroup>
          )}

          {selectedMod && appealsByModId[selectedMod.id] && (
            <UniversalGroup
              title={t('comp_linked_mason_appeal_group', 'Linked {Mason} Compliance Appeal')}
              icon={t('icon_rate_review', 'rate_review')}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black text-[var(--text)]">
                  {appealsByModId[selectedMod.id].mason_name ||
                    selectedMod.master_author ||
                    t('mason', '{Mason}')}
                </span>
                <span className={VAULT_CHIP_CLASS}>
                  <span
                    className={`material-symbols-outlined !text-[12px] ${
                      appealsByModId[selectedMod.id].is_open
                        ? 'text-[var(--accent)]'
                        : 'text-[var(--subtext)]'
                    }`}
                  >
                    {appealsByModId[selectedMod.id].is_open
                      ? t('icon_hourglass_top', 'hourglass_top')
                      : t('icon_verified', 'verified')}
                  </span>
                  <span
                    className={
                      appealsByModId[selectedMod.id].is_open
                        ? 'text-[var(--accent)]'
                        : 'text-[var(--subtext)]'
                    }
                  >
                    {appealsByModId[selectedMod.id].is_open
                      ? t('comp_appeal_pending_chip', 'Appeal Under Review')
                      : appealsByModId[selectedMod.id].outcome}
                  </span>
                </span>
              </div>

              <div className="text-[11px] font-bold text-[var(--subtext)] opacity-85">
                {appealsByModId[selectedMod.id].requested_outcome === 'reclassify_tier'
                  ? `${t('comp_appeal_requested_outcome', 'Requested Review Outcome')}: ${
                      getTierDetails(appealsByModId[selectedMod.id].suggested_tier || 3).label
                    }`
                  : appealsByModId[selectedMod.id].requested_outcome === 'false_positive_malware'
                    ? t(
                        'comp_appeal_opt_false_positive',
                        'False-Positive Malware / Heuristic Verification'
                      )
                    : t('comp_appeal_opt_clear_t0', 'Clear Flag — Restore Clean / Public Safe (T0)')}
              </div>

              <p className="text-xs font-semibold text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words m-0 glass-surface p-3 rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                {appealsByModId[selectedMod.id].appeal_statement}
              </p>

              {appealsByModId[selectedMod.id].reference_url && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const clean = normalizeExternalUrl(
                        appealsByModId[selectedMod.id].reference_url
                      );
                      if (clean) handleOpenUrl(clean);
                    }}
                    className="text-[11px] font-black text-[var(--accent)] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[14px]">
                      {t('icon_open_in_new', 'open_in_new')}
                    </span>
                    <span>{t('open_link', 'Open Link')}</span>
                  </button>
                </div>
              )}

              {appealsByModId[selectedMod.id].is_open && (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <ActionButton
                    variant="glass"
                    icon={t('icon_gavel', 'gavel')}
                    label={t('comp_appeal_uphold_btn', 'Uphold Current Tier')}
                    disabled={isSubmitting || !editReason.trim()}
                    onClick={() => handleResolveAppealDirect('uphold_flag')}
                  />
                  <ActionButton
                    variant="primary"
                    icon={t('icon_check_circle', 'check_circle')}
                    label={t('comp_appeal_approve_clear_btn', 'Approve & Clear (T0)')}
                    disabled={isSubmitting || !editReason.trim()}
                    onClick={() => handleResolveAppealDirect('clear_tier_0')}
                  />
                </div>
              )}
            </UniversalGroup>
          )}

          <UniversalGroup
            title={t('comp_enforcement', 'Compliance Enforcement')}
            icon={t('icon_policy', 'policy')}
          >
            <div className="flex flex-col gap-1.5 relative z-50">
              <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1">
                {t('assign_tier', 'Assign Compliance Tier')}
              </label>
              <CustomComplianceDropdown value={editTier} onChange={setEditTier} maxTier={8} />
            </div>

            <div className="flex flex-col gap-3 relative z-40">
              <ComplianceQuickTemplatePicker
                templates={getFclModerationTemplates(t, editTier)}
                currentValue={editReason}
                onSelect={setEditReason}
              />

              <UniversalTextArea
                label={`${t('tier_reason_req', 'Reason')} *`}
                value={editReason}
                onChange={setEditReason}
                placeholder={t('comp_reason_placeholder', 'Enter audit reason or {Mason} note...')}
              />
            </div>

            {selectedMod && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 w-full">
                <ActionButton
                  variant="glass"
                  icon={t('icon_check_circle', 'check_circle')}
                  label={t('btn_clear_flag', 'Clear Flag')}
                  disabled={isSubmitting || !editReason.trim()}
                  onClick={(e: React.MouseEvent) => handleClearFlag(e, selectedMod)}
                />
                <ActionButton
                  variant={editTier >= 7 ? 'danger' : 'primary'}
                  icon={t('icon_verified', 'verified')}
                  label={
                    isModPending(selectedMod)
                      ? t('btn_confirm_compliance', 'Confirm Compliance Tier')
                      : t('save', 'Save')
                  }
                  disabled={isSubmitting || !editReason.trim()}
                  onClick={(e: React.MouseEvent) =>
                    isModPending(selectedMod) ? handleSetFlag(e, selectedMod) : handleSaveTier()
                  }
                />
              </div>
            )}
          </UniversalGroup>

          {selectedMod && (
            <>
              <UniversalGroup
                title={t('comp_tracked_hashes_count', 'Tracked DNA Hashes')}
                icon={t('icon_fingerprint', 'fingerprint')}
                count={trackedHashes.length}
              >
                {trackedHashes.length > 0 && (
                  <div className="flex flex-col gap-1.5 w-full">
                    {trackedHashes.map((ver: any) => {
                      const hashStr = String(ver.dna_hash || '');
                      const hashPreview =
                        hashStr.length > 28
                          ? `${hashStr.slice(0, 16)}...${hashStr.slice(-8)}`
                          : hashStr;
                      return (
                        <div
                          key={ver.id || ver.dna_hash}
                          className="glass-surface rounded-xl px-3 py-2 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2.5 min-w-0"
                        >
                          <span className="text-[11px] font-mono text-[var(--text)] truncate min-w-0">
                            {hashPreview}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                            <span className={VAULT_CHIP_CLASS}>
                              <span className="text-[var(--accent)]">
                                {ver.version_label || '1.0'}
                              </span>
                            </span>
                            {ver.id && (
                              <button
                                type="button"
                                disabled={isMutatingFamily}
                                onClick={() => handleRemoveTrackedHash(ver.id)}
                                aria-label={t('remove', 'Remove')}
                                className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--subtext)] hover:text-[var(--danger)] transition-colors cursor-pointer disabled:opacity-40"
                              >
                                <span className="material-symbols-outlined !text-[14px]">
                                  {t('icon_close', 'close')}
                                </span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <UniversalInput
                  label={t('comp_companion_hash_label', 'Companion SHA-256 Hash')}
                  value={newTrackedHash}
                  onChange={setNewTrackedHash}
                  placeholder={t('comp_companion_hash_ph', '64-character SHA-256 hash...')}
                  className="font-mono"
                />

                <div className="flex items-end gap-2.5 w-full">
                  <UniversalInput
                    wrapperClassName="flex-1 min-w-0"
                    label={t('version', 'Version')}
                    value={newTrackedLabel}
                    onChange={setNewTrackedLabel}
                    placeholder={t('comp_companion_ver_ph', '1.0 / addon')}
                  />
                  <ActionButton
                    variant="glass"
                    icon={t('icon_add', 'add')}
                    label={t('add', 'Add')}
                    className="!h-11 !px-4 shrink-0"
                    disabled={isMutatingFamily || !/^[0-9a-f]{64}$/i.test(newTrackedHash.trim())}
                    onClick={handleAddTrackedHash}
                  />
                </div>
              </UniversalGroup>

              <UniversalGroup
                title={t('comp_linked_family_count', 'Linked Family')}
                icon={t('icon_account_tree', 'account_tree')}
                count={familyRelations.length}
              >
                {familyRelations.length > 0 && (
                  <div className="flex flex-col gap-1.5 w-full">
                    {familyRelations.map((rel: any) => (
                      <div
                        key={rel.id || rel.peerId}
                        className="glass-surface rounded-xl px-3 py-2 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2.5 min-w-0"
                      >
                        <span className="text-xs font-bold text-[var(--text)] truncate min-w-0">
                          {rel.peer?.name || rel.peerId}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="text-[var(--accent)]">
                              {rel.relationship_type || 'addon'}
                            </span>
                          </span>
                          {rel.peer?.compliance_tier !== undefined && (
                            <span className={VAULT_CHIP_CLASS}>
                              <span>
                                {t('stat_tier', 'Tier')} {rel.peer.compliance_tier}
                              </span>
                            </span>
                          )}
                          {rel.id && (
                            <button
                              type="button"
                              disabled={isMutatingFamily}
                              onClick={() => handleUnlinkFamilyRel(rel.id)}
                              aria-label={t('remove', 'Remove')}
                              className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--subtext)] hover:text-[var(--danger)] transition-colors cursor-pointer disabled:opacity-40"
                            >
                              <span className="material-symbols-outlined !text-[14px]">
                                {t('icon_close', 'close')}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start">
                  <div className="sm:col-span-4 flex flex-col gap-1.5 relative z-40">
                    <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1 leading-tight">
                      {t('comp_family_rel_type', 'Relationship')}
                    </label>
                    <CustomDropdown
                      value={familyRelType}
                      options={[
                        { id: 'addon', label: t('rel_addon', 'Addon') },
                        { id: 'twin', label: t('rel_twin', 'Twin') },
                        { id: 'flavor', label: t('rel_flavor', 'Flavor') },
                        { id: 'beta', label: t('rel_beta', 'Beta') },
                      ]}
                      onChange={(v: any) => {
                        const val = Array.isArray(v) ? v[0] : v;
                        if (val) setFamilyRelType(val as any);
                      }}
                      disableTint={true}
                    />
                  </div>
                  <div className="sm:col-span-8 relative">
                    <UniversalInput
                      label={t(
                        'comp_family_search_label',
                        'Link Family {Mod} (Name or SHA-256)'
                      )}
                      value={familyLinkSearch}
                      onChange={setFamilyLinkSearch}
                      placeholder={t('search_ph', 'Search {mods}...')}
                    />
                    {familyLinkResults.length > 0 && (
                      <div className="mt-1 glass-surface rounded-xl border border-[color-mix(in_srgb,var(--text)_15%,transparent)] max-h-40 overflow-y-auto custom-scrollbar flex flex-col p-1 gap-0.5">
                        {familyLinkResults.map((fm: any) => (
                          <button
                            key={fm.id}
                            type="button"
                            disabled={isMutatingFamily}
                            onClick={() => handleLinkFamilyMod(fm)}
                            className="w-full text-left px-3 py-1.5 rounded-lg hover:bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] flex items-center justify-between gap-2 text-xs text-[var(--text)] cursor-pointer"
                          >
                            <span className="font-bold truncate">{fm.name}</span>
                            <span className="text-[10px] font-black text-[var(--accent)] shrink-0">
                              + {familyRelType.toUpperCase()}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {familyRelations.length > 0 && (
                  <SidePanelPillToggle
                    label={t(
                      'comp_cascade_family_tier',
                      'Cascade Tier & Active Enforcement to Linked Family'
                    )}
                    icon={t('icon_hub', 'hub')}
                    checked={cascadeFamily}
                    onChange={setCascadeFamily}
                  />
                )}
              </UniversalGroup>
            </>
          )}
        </div>
      </SidePanel>

      <SharedMetadataEditorSidePanel
        isOpen={!!metadataMod}
        onClose={() => setMetadataMod(null)}
        activeMod={metadataMod}
        masonsList={masonsList}
        onModUpdated={fetchMods}
      />
    </ElevatedHubLayout>
  );
}
