import { supabaseAuth, getBrandConfig } from '../../supabase';
import { isDesktop } from '../../utils/envUtils';
import {
  scrubLogUserData,
  formatZeroPiiUtcHourTimestamp,
  quantizeZeroPiiViewportClass,
} from '../../utils/logScrubber';
import packageJson from '../../../package.json';
import { isClientOnDevBuildStream } from '../../utils/supporterManager';
import {
  submitValidatedPartnerSpokeApplication,
  validateApplyingSpokeDatabase,
} from '../../utils/spokeHealthClient';
import {
  BLINDED_EMAIL_REGEX,
  collectAllLegalTargetIdentifiers,
  DEFAULT_LEGAL_COMPLIANCE_DRAFT,
  isLegalComplianceDraftValid,
  LegalComplianceDraft,
} from '../../landing/DmcaAndLegalFlowSteps';

export function useWebLandingSubmissionFlows({
  t,
  session,
  pushToast,
  isStandalone,
  setIsFeedbackDrawerOpen,
  setFeedbackPlatform,
  feedbackPlatform,
  setFeedbackStream,
  feedbackStream,
  setFeedbackSentiment,
  feedbackSentiment,
  setFeedbackBugChannel,
  feedbackBugChannel,
  setFeedbackTitle,
  feedbackTitle,
  setFeedbackBody,
  feedbackBody,
  setFeedbackDiagnostics,
  feedbackDiagnostics,
  setFeedbackAutoLogs,
  feedbackAutoLogs,
  setIsEditingAutoTelemetry,
  setActiveFbStep,
  setMaxFbStep,
  setIsSubmittingFeedback,
  setIsContactDrawerOpen,
  setContactChannel,
  contactChannel,
  contactReplyTo,
  setContactSubject,
  contactSubject,
  setContactBody,
  contactBody,
  setActiveContactStep,
  setMaxContactStep,
  setIsSubmittingContact,
  legalDraft,
  setLegalDraft,
  setIsPartnerDrawerOpen,
  setPartnerGate1,
  partnerGate1,
  setPartnerGate2,
  partnerGate2,
  setPartnerGate3,
  partnerGate3,
  setPartnerGate4,
  partnerGate4,
  setPartnerGameTitle,
  partnerGameTitle,
  setPartnerExtensions,
  partnerExtensions,
  setPartnerLeadContact,
  partnerLeadContact,
  setPartnerCommunityUrl,
  partnerCommunityUrl,
  partnerTeamSize,
  partnerInfraReadiness,
  partnerSupabaseUrl = '',
  setPartnerSupabaseUrl,
  partnerSupabaseAnonKey = '',
  setPartnerSupabaseAnonKey,
  partnerValidationReport,
  setPartnerValidationReport,
  setIsValidatingPartnerDb,
  setPartnerValidationError,
  isPartnerSandboxSimulation = false,
  setIsPartnerSandboxSimulation,
  setDirectConnectTicket,
  setPartnerVision,
  partnerVision,
  setActivePartnerStep,
  setMaxPartnerStep,
  setIsSubmittingPartner,
  setIsKeeperAppDrawerOpen,
  setKeeperGate1,
  keeperGate1,
  setKeeperGate2,
  keeperGate2,
  setKeeperGate3,
  keeperGate3,
  setKeeperFocus,
  keeperFocus,
  setKeeperHandle,
  keeperHandle,
  setKeeperContact,
  keeperContact,
  setKeeperPortfolio,
  keeperPortfolio,
  setKeeperAvailability,
  keeperAvailability,
  setKeeperExperienceLevel,
  keeperExperienceLevel,
  setKeeperTimezone,
  keeperTimezone,
  setKeeperSkills,
  keeperSkills,
  setKeeperExperience,
  keeperExperience,
  setKeeperMotivation,
  keeperMotivation,
  setActiveKeeperStep,
  setMaxKeeperStep,
  setIsSubmittingKeeper,
  setActivePartnerCovenant,
  setReviewedPartnersDoc,
  setReviewedComplianceDoc,
  autoCapturePlatformDiagnostics,
  fetchMyPlatformTickets,
}: any) {
  const openFeedbackChannel = (
    platform: 'Desktop App' | 'Website' | 'Mobile PWA',
    stream:
      | 'Feature Request'
      | 'Public Build Feedback'
      | 'Beta Build Feedback'
      | 'Core Bug Report'
  ) => {
    setFeedbackPlatform(platform);
    setFeedbackStream(stream);
    setIsEditingAutoTelemetry(false);
    if (stream === 'Core Bug Report') {
      autoCapturePlatformDiagnostics();
      setActiveFbStep(2);
      setMaxFbStep(2);
    } else {
      setActiveFbStep(0);
      setMaxFbStep(0);
    }
    setIsFeedbackDrawerOpen(true);
  };

  const resetFeedbackFlow = () => {
    setFeedbackPlatform(
      isDesktop() ? 'Desktop App' : isStandalone ? 'Mobile PWA' : 'Website'
    );
    setFeedbackStream('Feature Request');
    setFeedbackSentiment('Constructive');
    setFeedbackBugChannel(
      isClientOnDevBuildStream() ? 'Beta / Dev Build' : 'Public Build'
    );
    setFeedbackTitle('');
    setFeedbackBody('');
    setFeedbackDiagnostics('');
    setFeedbackAutoLogs('');
    setIsEditingAutoTelemetry(false);
    setActiveFbStep(0);
    setMaxFbStep(0);
  };

  const resetContactFlow = () => {
    setContactChannel('Direct Contact - General');
    setContactSubject('');
    setContactBody('');
    setLegalDraft(DEFAULT_LEGAL_COMPLIANCE_DRAFT);
    setActiveContactStep(0);
    setMaxContactStep(0);
  };

  const resetPartnerFlow = () => {
    setPartnerGate1(false);
    setPartnerGate2(false);
    setPartnerGate3(false);
    setPartnerGate4(false);
    setReviewedPartnersDoc(false);
    setReviewedComplianceDoc(false);
    setActivePartnerCovenant(null);
    setPartnerGameTitle('');
    setPartnerExtensions('');
    setPartnerLeadContact('');
    setPartnerCommunityUrl('');
    setPartnerSupabaseUrl?.('');
    setPartnerSupabaseAnonKey?.('');
    setPartnerValidationReport?.(null);
    setPartnerValidationError?.(null);
    setIsPartnerSandboxSimulation?.(false);
    setPartnerVision('');
    setActivePartnerStep(0);
    setMaxPartnerStep(0);
  };

  const handleSubmitPlatformFeedback = async () => {
    if (!feedbackTitle.trim() || !feedbackBody.trim()) {
      pushToast(
        t('fill_required_fields', 'Please fill all required fields'),
        'warning'
      );
      return;
    }
    setIsSubmittingFeedback(true);
    try {
      const uid =
        session?.user?.id && session.user.id !== 'local_citizen'
          ? session.user.id
          : null;
      const ticketCategory =
        feedbackStream === 'Core Bug Report'
          ? 'Bug Report'
          : `${feedbackPlatform} - ${feedbackStream}`;
      const prefixTag =
        feedbackStream === 'Core Bug Report'
          ? `[Core Bug • ${feedbackPlatform} • ${feedbackBugChannel}]`
          : `[${feedbackPlatform} • ${feedbackStream}]`;

      const brand = getBrandConfig();
      const appTitle = brand.appTitle || 'Sanctuary OS';
      const rawCombinedLogs =
        feedbackStream === 'Core Bug Report'
          ? feedbackAutoLogs.trim() || feedbackDiagnostics.trim()
          : feedbackDiagnostics.trim()
            ? `--- TELEMETRY: ${appTitle} Logs (OS) ---\nPlatform Summary: ${feedbackDiagnostics.trim()}\nDisplay Class: ${quantizeZeroPiiViewportClass()}\nPlatform Stream: ${feedbackPlatform} (${feedbackStream})\nCaptured At: ${formatZeroPiiUtcHourTimestamp()}`
            : '';
      const combinedLogs = rawCombinedLogs ? scrubLogUserData(rawCombinedLogs) : '';

      const { error } = await supabaseAuth.from('keeper_tickets').insert({
        author_id: uid,
        ticket_type: ticketCategory,
        title: `${prefixTag} ${scrubLogUserData(feedbackTitle.trim())}`,
        description: scrubLogUserData(feedbackBody.trim()),
        status: 'NEW',
        metadata: {
          logs: combinedLogs || null,
          feedback_meta: {
            platform: feedbackPlatform,
            stream: feedbackStream,
            sentiment:
              feedbackStream === 'Core Bug Report'
                ? 'Bug Report'
                : feedbackSentiment,
            bug_channel:
              feedbackStream === 'Core Bug Report'
                ? feedbackBugChannel
                : undefined,
            build_version: packageJson.version,
            auto_captured: feedbackStream === 'Core Bug Report',
            author_label:
              session?.user?.user_metadata?.username ||
              'Community Member',
          },
        },
      });
      if (error) throw error;
      pushToast(
        t(
          'landing_feedback_toast_success',
          'Dispatched to Keepers Core! Thank you for helping shape Sanctuary OS.'
        ),
        'success'
      );
      resetFeedbackFlow();
      setIsFeedbackDrawerOpen(false);
      fetchMyPlatformTickets();
    } catch (err: any) {
      pushToast(
        err?.message ||
          t(
            'landing_feedback_toast_err',
            'Failed to dispatch feedback. Please try again.'
          ),
        'error'
      );
    } finally {
      setIsSubmittingFeedback(false);
    }
  };

  const handleSubmitDirectContact = async () => {
    if (
      contactChannel === 'Direct Contact - Legal & Compliance' &&
      legalDraft?.subType !== 'privacy_general'
    ) {
      const rawSessionEmail = String(session?.user?.email || '');
      const unblinded = !BLINDED_EMAIL_REGEX.test(rawSessionEmail)
        ? rawSessionEmail
        : '';
      const resolvedReply =
        legalDraft?.subType === 'privacy_general'
          ? contactReplyTo.trim() || rawSessionEmail
          : contactReplyTo.trim() || unblinded;

      const typedDraft = legalDraft as LegalComplianceDraft;
      if (
        !typedDraft ||
        !isLegalComplianceDraftValid(
          typedDraft,
          resolvedReply,
          contactSubject,
          contactBody
        )
      ) {
        pushToast(
          t(
            'dmca_incomplete_notice_err',
            'Please complete all required statutory elements and attestations before submitting.'
          ),
          'warning'
        );
        return;
      }

      setIsSubmittingContact(true);
      try {
        const { data, error } = await supabaseAuth.functions.invoke('game-gateway', {
          body: {
            action: 'submit_dmca_or_legal_notice',
            payload: {
              notice_type: typedDraft.subType,
              report_category: typedDraft.reportCategory || 'csam_2258a',
              target_scope: typedDraft.targetScope,
              target_spoke_id:
                typedDraft.targetScope === 'spoke' ? typedDraft.targetSpokeId : null,
              target_identifiers: collectAllLegalTargetIdentifiers(typedDraft),
              original_notice_id: typedDraft.originalNoticeId.trim() || null,
              work_description:
                typedDraft.subType === 'privacy_general'
                  ? contactBody.trim()
                  : typedDraft.workDescription.trim(),
              work_url: typedDraft.workUrl.trim() || null,
              subject: contactSubject.trim() || undefined,
              description: contactBody.trim() || undefined,
              legal_contact: {
                full_legal_name: typedDraft.fullLegalName.trim(),
                company_or_agent: typedDraft.companyOrAgent.trim(),
                physical_address: typedDraft.physicalAddress.trim(),
                phone: typedDraft.phone.trim(),
                email: resolvedReply,
              },
              good_faith_attested: typedDraft.goodFaithAttested,
              perjury_authority_attested: typedDraft.perjuryAuthorityAttested,
              jurisdiction_attested: typedDraft.jurisdictionAttested,
              forwarding_acknowledged:
                typedDraft.subType !== 'privacy_general'
                  ? true
                  : typedDraft.forwardingAcknowledged,
              electronic_signature:
                typedDraft.electronicSignature.trim() ||
                typedDraft.fullLegalName.trim(),
            },
          },
        });
        if (error || data?.error || data?.ok === false) {
          throw new Error(
            error?.message ||
              data?.error ||
              'Failed to submit statutory legal/DMCA notice'
          );
        }
        if (data?.hub_ticket_id) {
          void supabaseAuth.functions
            .invoke('keeper-email-dispatch', {
              body: { mode: 'ticket_ack', ticket_id: data.hub_ticket_id },
            })
            .catch(() => {});
        }
        pushToast(
          data?.relay_status === 'PENDING_NCMEC_REPORT'
            ? t(
                'report_act_tier7_sealed_toast',
                'Emergency REPORT Act filing locked at Tier 7 and sealed in Keepers Core 1-Year Forensic Preservation Vault for NCMEC CyberTipline review.'
              )
            : data?.relay_status === 'SPOKE_PENDING_SLA'
              ? typedDraft.subType === 'take_it_down_ncii'
                ? t(
                    'take_it_down_spoke_relay_toast',
                    'TAKE IT DOWN Act notice soft-hidden at Tier 6 across identical SHA-256 hashes and routed to Partner Spoke Wayfinder & Oversight queue (48h SLA).'
                  )
                : t(
                    'dmca_spoke_relay_toast',
                    'Statutory DMCA notice soft-hidden at Tier 5 and routed to Partner Spoke Wayfinder & Oversight queue (48h SLA).'
                  )
              : t(
                  'landing_contact_toast_success',
                  'Direct inquiry dispatched to the Keepers human review queue.'
                ),
          'success'
        );
        resetContactFlow();
        setIsContactDrawerOpen(false);
        fetchMyPlatformTickets();
      } catch (err: any) {
        pushToast(
          err?.message ||
            t(
              'landing_feedback_toast_err',
              'Failed to dispatch feedback. Please try again.'
            ),
          'error'
        );
      } finally {
        setIsSubmittingContact(false);
      }
      return;
    }

    const rawReplyContact = contactReplyTo.trim();
    const replyContact =
      rawReplyContact && !/@blind\.sanctuaryos\.(net|local)$/i.test(rawReplyContact)
        ? rawReplyContact
        : '';
    if (!contactSubject.trim() || !contactBody.trim()) {
      pushToast(
        t('fill_required_fields', 'Please fill all required fields'),
        'warning'
      );
      return;
    }
    setIsSubmittingContact(true);
    try {
      const uid =
        session?.user?.id && session.user.id !== 'local_citizen'
          ? session.user.id
          : null;
      const ticketId = crypto.randomUUID();

      // Mint a 128-bit Zero-PII Anonymous Ticket Claim Code (`SNCTK-XXXX-XXXX-XXXX-XXXX`)
      // Only its SHA-256 hash is stored on the server so inquiries work with zero email or Discord PII.
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const rnd = new Uint8Array(16);
      crypto.getRandomValues(rnd);
      const groups: string[] = [];
      for (let g = 0; g < 4; g++) {
        let seg = '';
        for (let j = 0; j < 4; j++) {
          seg += alphabet[rnd[g * 4 + j] % alphabet.length];
        }
        groups.push(seg);
      }
      const rawClaimCode = `SNCTK-${groups.join('-')}`;
      const normClaim = rawClaimCode.replace(/[^A-Z0-9]/g, '');
      const claimDigest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`sanctuary-ticket-claim-v1:${normClaim}`)
      );
      const claimCodeHash = Array.from(new Uint8Array(claimDigest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');

      const cleanBody = scrubLogUserData(contactBody.trim());
      const cleanSubj = scrubLogUserData(contactSubject.trim());

      const { error } = await supabaseAuth.from('keeper_tickets').insert({
        id: ticketId,
        author_id: uid,
        ticket_type: contactChannel,
        title: `[${contactChannel.replace('Direct Contact - ', 'Contact • ')}] ${cleanSubj}`,
        description: replyContact
          ? `${cleanBody}\n\n---\nReply Contact: ${replyContact}`
          : cleanBody,
        status: 'NEW',
        metadata: {
          support_domain: 'platform',
          contact_meta: {
            channel: contactChannel,
            ...(replyContact ? { reply_contact: replyContact } : {}),
            claim_code_hash: claimCodeHash,
            zero_pii_claim_enabled: true,
            human_review_guaranteed: true,
          },
        },
      });
      if (error) throw error;

      try {
        const savedRaw = localStorage.getItem('sanctuary_saved_claim_codes_v1');
        const savedList = savedRaw ? JSON.parse(savedRaw) : [];
        const nextSaved = [
          {
            ticket_id: ticketId,
            claim_code: rawClaimCode,
            title: cleanSubj,
            created_at: new Date().toISOString(),
          },
          ...(Array.isArray(savedList) ? savedList : []).slice(0, 19),
        ];
        localStorage.setItem('sanctuary_saved_claim_codes_v1', JSON.stringify(nextSaved));
        navigator.clipboard?.writeText(rawClaimCode).catch(() => {});
      } catch {}

      if (replyContact) {
        void supabaseAuth.functions
          .invoke('keeper-email-dispatch', {
            body: { mode: 'ticket_ack', ticket_id: ticketId },
          })
          .catch(() => {});
      }
      pushToast(
        `${t(
          'landing_contact_claim_code_toast',
          'Inquiry dispatched! Zero-PII Claim Code copied to clipboard:'
        )} ${rawClaimCode}`,
        'success'
      );
      setContactSubject('');
      setContactBody('');
      setIsContactDrawerOpen(false);
      fetchMyPlatformTickets();
    } catch (err: any) {
      pushToast(
        err?.message ||
          t(
            'landing_feedback_toast_err',
            'Failed to dispatch feedback. Please try again.'
          ),
        'error'
      );
    } finally {
      setIsSubmittingContact(false);
    }
  };

  const handleValidatePartnerDatabase = async () => {
    const cleanPreUrl = String(partnerSupabaseUrl || '')
      .trim()
      .replace(/\/+$/, '');
    const cleanPreAnon = String(partnerSupabaseAnonKey || '').trim();
    if (!cleanPreUrl || !cleanPreAnon) {
      pushToast(
        t(
          'spoke_val_missing_coords',
          'Paste your Spoke Supabase URL & Publishable/Anon Key first.'
        ),
        'warning'
      );
      return;
    }
    setIsValidatingPartnerDb?.(true);
    setPartnerValidationError?.(null);
    try {
      const proposedSchemaId = partnerGameTitle
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 24);
      const report = await validateApplyingSpokeDatabase({
        supabaseUrl: cleanPreUrl,
        supabaseAnonKey: cleanPreAnon,
        gameTitle: partnerGameTitle.trim() || undefined,
        schemaId: proposedSchemaId || undefined,
        sandboxTestMode: Boolean(isPartnerSandboxSimulation),
      });
      setPartnerValidationReport?.(report);
      if (report.is_ready) {
        pushToast(
          t(
            'spoke_val_passed_toast',
            'Spoke database, tables & Row-Level Security policies verified!'
          ),
          'success'
        );
      } else {
        pushToast(
          report.issues[0] ||
            t(
              'spoke_val_failed_err',
              'Database or RLS validation found items needing attention.'
            ),
          'warning'
        );
      }
    } catch (err: any) {
      const msg =
        err?.message ||
        t(
          'spoke_val_failed_err',
          'Unable to validate Spoke database & RLS.'
        );
      setPartnerValidationReport?.(null);
      setPartnerValidationError?.(msg);
      pushToast(msg, 'error');
    } finally {
      setIsValidatingPartnerDb?.(false);
    }
  };

  const handleSubmitPartnerApplication = async () => {
    const cleanPreUrl = String(partnerSupabaseUrl || '')
      .trim()
      .replace(/\/+$/, '');
    const cleanPreAnon = String(partnerSupabaseAnonKey || '').trim();

    if (!cleanPreUrl || !cleanPreAnon) {
      pushToast(
        t(
          'spoke_val_missing_coords',
          'Spoke Supabase URL & Publishable/Anon Key are required.'
        ),
        'warning'
      );
      return;
    }
    if (!partnerValidationReport?.is_ready) {
      pushToast(
        t(
          'spoke_val_must_pass_err',
          'Run and pass Live Spoke Database & RLS Validation before submitting.'
        ),
        'warning'
      );
      return;
    }
    if (!partnerGate4) {
      pushToast(
        t(
          'partner_covenants_title',
          'Review and accept the Partners Agreement & Compliance Protocol.'
        ),
        'warning'
      );
      return;
    }
    const lastSent = Number(
      localStorage.getItem('sanctuary_partner_app_last_ts') || '0'
    );
    if (!isPartnerSandboxSimulation && Date.now() - lastSent < 10 * 60 * 1000) {
      pushToast(
        t(
          'landing_partner_err_cooldown',
          'A Partner Spoke application was recently submitted from this device. Keepers are reviewing your dossier.'
        ),
        'warning'
      );
      return;
    }
    if (
      !partnerGameTitle.trim() ||
      !partnerExtensions.trim() ||
      !partnerLeadContact.trim() ||
      partnerVision.trim().length < 50
    ) {
      pushToast(
        t('fill_required_fields', 'Please fill all required fields'),
        'warning'
      );
      return;
    }
    setIsSubmittingPartner(true);
    try {
      const proposedSchemaId = partnerGameTitle
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 24);

      const res = await submitValidatedPartnerSpokeApplication({
        gameTitle: partnerGameTitle.trim(),
        proposedSchemaId,
        primaryExtensions: partnerExtensions.trim(),
        leadContact: partnerLeadContact.trim(),
        communityUrl: partnerCommunityUrl.trim(),
        teamSize: partnerTeamSize,
        visionSummary: partnerVision.trim(),
        supabaseUrl: cleanPreUrl,
        supabaseAnonKey: cleanPreAnon,
        partnersCovenantAccepted: Boolean(partnerGate4),
        sandboxTestMode: Boolean(isPartnerSandboxSimulation),
      });

      if (res?.validation) {
        setPartnerValidationReport?.(res.validation);
      }
      if (!res?.success || res?.validation_failed) {
        const failMsg =
          res?.error ||
          t(
            'spoke_val_failed_err',
            'Applying Spoke database failed table & RLS validation.'
          );
        setPartnerValidationError?.(failMsg);
        pushToast(failMsg, 'error');
        return;
      }

      if (res.ticket_id) {
        void supabaseAuth.functions
          .invoke('keeper-email-dispatch', {
            body: { mode: 'ticket_ack', ticket_id: res.ticket_id },
          })
          .catch(() => {});
      }

      if (res.claim_code && res.ticket_id) {
        try {
          const savedRaw = localStorage.getItem(
            'sanctuary_saved_claim_codes_v1'
          );
          const savedList = savedRaw ? JSON.parse(savedRaw) : [];
          const nextSaved = [
            {
              ticket_id: res.ticket_id,
              claim_code: res.claim_code,
              title: `[Partner Spoke] ${partnerGameTitle.trim()}`,
              created_at: new Date().toISOString(),
            },
            ...(Array.isArray(savedList) ? savedList : []).slice(0, 19),
          ];
          localStorage.setItem(
            'sanctuary_saved_claim_codes_v1',
            JSON.stringify(nextSaved)
          );
          navigator.clipboard?.writeText(res.claim_code).catch(() => {});
        } catch {}
      }

      if (!isPartnerSandboxSimulation) {
        localStorage.setItem('sanctuary_partner_app_last_ts', String(Date.now()));
      }
      setIsPartnerSandboxSimulation?.(false);
      pushToast(
        res.claim_code
          ? `${t(
              'landing_partner_toast_success',
              'Partner Spoke Dossier transmitted to Keepers Core for architectural review!'
            )} (${res.claim_code})`
          : t(
              'landing_partner_toast_success',
              'Partner Spoke Dossier transmitted to Keepers Core for architectural review!'
            ),
        'success'
      );
      setPartnerGameTitle('');
      setPartnerExtensions('');
      setPartnerCommunityUrl('');
      setPartnerSupabaseUrl?.('');
      setPartnerSupabaseAnonKey?.('');
      setPartnerValidationReport?.(null);
      setPartnerValidationError?.(null);
      setPartnerVision('');
      setIsPartnerDrawerOpen(false);
      await fetchMyPlatformTickets();
      if (res.ticket) {
        setDirectConnectTicket?.(res.ticket);
      }
    } catch (err: any) {
      pushToast(
        err?.message ||
          t(
            'landing_feedback_toast_err',
            'Failed to dispatch feedback. Please try again.'
          ),
        'error'
      );
    } finally {
      setIsSubmittingPartner(false);
    }
  };

  const resetKeeperFlow = () => {
    setKeeperGate1(false);
    setKeeperGate2(false);
    setKeeperGate3(false);
    setKeeperFocus('Systems & Backend Engineer (Rust / Tauri)');
    setKeeperHandle(
      session?.user?.user_metadata?.username ||
        ''
    );
    setKeeperContact(session?.user?.email || '');
    setKeeperPortfolio('');
    setKeeperAvailability('Part-Time (5–15 hrs/wk)');
    setKeeperExperienceLevel('Mid-Level (2–5 Years)');
    setKeeperTimezone('Americas (UTC-8 to UTC-3)');
    setKeeperSkills(['Rust', 'TypeScript / React']);
    setKeeperExperience('');
    setKeeperMotivation('');
    setActiveKeeperStep(0);
    setMaxKeeperStep(0);
  };

  const handleSubmitKeeperApplication = async () => {
    if (!keeperGate1 || !keeperGate2 || !keeperGate3) {
      pushToast(
        t(
          'landing_keeper_gate_hdr',
          'Step 1: Open Position, Commitment & Foundry Standards'
        ),
        'warning'
      );
      return;
    }
    const lastSent = Number(
      localStorage.getItem('sanctuary_keeper_app_last_ts') || '0'
    );
    if (Date.now() - lastSent < 10 * 60 * 1000) {
      pushToast(
        t(
          'landing_keeper_err_cooldown',
          'An application to Sanctuary Foundry was recently submitted from this device. Keepers are reviewing your dossier in Keepers Core.'
        ),
        'warning'
      );
      return;
    }
    const finalHandle =
      keeperHandle.trim() ||
      session?.user?.user_metadata?.username ||
      '';
    const finalContact = keeperContact.trim() || session?.user?.email || '';
    if (!finalHandle || !finalContact || keeperExperience.trim().length < 40) {
      pushToast(
        t('fill_required_fields', 'Please fill all required fields'),
        'warning'
      );
      return;
    }
    setIsSubmittingKeeper(true);
    try {
      const uid =
        session?.user?.id && session.user.id !== 'local_citizen'
          ? session.user.id
          : null;
      const orgTitle = getBrandConfig().orgName || 'Sanctuary Foundry';
      const formattedDossier = [
        `Organization: ${orgTitle}`,
        `Position Applied For: ${keeperFocus}`,
        `Applicant Name / Handle: ${finalHandle}`,
        `Direct Contact: ${finalContact}`,
        `Weekly Availability: ${keeperAvailability}`,
        `Experience Level: ${keeperExperienceLevel}`,
        `Primary Timezone / Region: ${keeperTimezone}`,
        `Technical Stack & Domains: ${keeperSkills.length > 0 ? keeperSkills.join(', ') : 'None Selected'}`,
        `GitHub / Portfolio / Profile URL: ${keeperPortfolio.trim() || 'N/A'}`,
        ``,
        `Shipped Projects & Technical Background:`,
        keeperExperience.trim(),
        ...(keeperMotivation.trim()
          ? [``, `Role Approach / Why ${orgTitle}:`, keeperMotivation.trim()]
          : []),
      ].join('\n');

      const ticketId = crypto.randomUUID();
      const { error } = await supabaseAuth.from('keeper_tickets').insert({
        id: ticketId,
        author_id: uid,
        ticket_type: 'Keeper Application',
        title: `[${orgTitle} Application] ${finalHandle} — ${keeperFocus}`,
        description: formattedDossier,
        status: 'NEW',
        metadata: {
          keeper_application: {
            organization: orgTitle,
            applicant_handle: finalHandle,
            applicant_contact: finalContact,
            user_id: uid,
            clearance_focus: keeperFocus,
            availability: keeperAvailability,
            experience_level: keeperExperienceLevel,
            timezone: keeperTimezone,
            skills: keeperSkills,
            portfolio_url: keeperPortfolio.trim(),
            experience_summary: keeperExperience.trim(),
            role_motivation: keeperMotivation.trim(),
            covenants_verified: true,
          },
        },
      });
      if (error) throw error;
      void supabaseAuth.functions
        .invoke('keeper-email-dispatch', {
          body: { mode: 'ticket_ack', ticket_id: ticketId },
        })
        .catch(() => {});
      localStorage.setItem('sanctuary_keeper_app_last_ts', String(Date.now()));
      pushToast(
        t(
          'landing_keeper_toast_success',
          'Application submitted to Sanctuary Foundry! Keepers will review your dossier inside Keepers Core.'
        ),
        'success'
      );
      setKeeperExperience('');
      setKeeperMotivation('');
      setKeeperPortfolio('');
      setIsKeeperAppDrawerOpen(false);
      fetchMyPlatformTickets();
    } catch (err: any) {
      pushToast(
        err?.message ||
          t(
            'landing_feedback_toast_err',
            'Failed to dispatch feedback. Please try again.'
          ),
        'error'
      );
    } finally {
      setIsSubmittingKeeper(false);
    }
  };

  return {
    openFeedbackChannel,
    resetFeedbackFlow,
    resetContactFlow,
    resetPartnerFlow,
    handleSubmitPlatformFeedback,
    handleSubmitDirectContact,
    handleValidatePartnerDatabase,
    handleSubmitPartnerApplication,
    resetKeeperFlow,
    handleSubmitKeeperApplication,
  };
}
