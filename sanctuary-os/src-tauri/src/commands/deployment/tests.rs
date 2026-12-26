use super::{airgap::*, airgap_journal::*, lab_save_and_telemetry::*, lab_session::*, lab_staging::*, lab_types_and_audio::*};

mod lab_safety_tests {
    use super::*;

    fn make_test_schema(save_folders: Vec<&str>, save_exts: Vec<&str>) -> Option<crate::schema::GameSchema> {
        let json = serde_json::json!({
            "id": "unit_test_engine",
            "game_id": "unit_test_engine",
            "display_name": "Unit Test Engine",
            "executable_names": [],
            "time_capsule": {
                "save_airgap_targets": save_folders,
                "world_state_targets": [],
                "engine_state_targets": []
            },
            "lab_verification": {
                "required_active_seconds": 60,
                "require_focus": true,
                "require_save_checkpoint": true,
                "save_extensions": save_exts
            }
        });
        Some(serde_json::from_value(json).expect("valid test schema"))
    }

    #[test]
    fn test_dual_vault_airgap_evacuates_mirrors_and_heals_external_tampering() {
        let base = std::env::temp_dir().join(format!(
            "sanctuary_airgap_test_{}",
            uuid::Uuid::new_v4()
        ));
        let docs_dir = base.join("UserData");
        let vault_dir = base.join("Vault");
        let live_saves = docs_dir.join("SaveSlots");
        std::fs::create_dir_all(&live_saves).unwrap();
        std::fs::create_dir_all(&vault_dir).unwrap();

        let original_save_bytes = b"{\"world\":\"PreciousUserCampaign\",\"playtime_hours\":412,\"gold\":999999}";
        let live_slot_path = live_saves.join("campaign_01.json");
        std::fs::write(&live_slot_path, original_save_bytes).unwrap();

        // Include case-variant duplicate targets ("SaveSlots" + "saveslots") to verify zero double-swap!
        let schema = make_test_schema(vec!["SaveSlots", "saveslots"], vec![".json"]);
        let storage = resolve_airgap_storage_paths(
            &docs_dir,
            Some(&vault_dir.to_string_lossy()),
        );

        apply_save_airgap_with_vault(
            &docs_dir.to_string_lossy(),
            Some(&vault_dir.to_string_lossy()),
            true,
            &schema,
        )
        .expect("Airgap enable must succeed");

        // Live folder is now an isolated sandbox; original save is NOT in live folder,
        // and ZERO .sanctuary_* marker files/folders exist inside docs_dir (EA App / Steam Cloud safe)!
        assert!(!live_saves.join("campaign_01.json").exists());
        assert!(!live_saves.join(".sanctuary_sandbox_marker").exists());
        assert!(!docs_dir.join(".sanctuary_lab_airgap").exists());
        assert!(!docs_dir.join(".sanctuary_lab_sandbox").exists());

        // Write a sandbox test save inside the live folder during test
        std::fs::write(
            live_saves.join("sandbox_run.json"),
            b"{\"world\":\"DisposableLabSandboxRun\"}",
        )
        .unwrap();

        // Simulate catastrophic user/external interference: delete the primary airgap save folder!
        let primary_airgap_target = storage.primary_airgap_root.join("SaveSlots");
        set_tree_readonly(&primary_airgap_target, false);
        std::fs::remove_dir_all(&primary_airgap_target).unwrap();
        assert!(!primary_airgap_target.exists());

        // Re-invoke enable=true while primary airgap folder is missing: must STILL refuse to overwrite the Vault mirror!
        apply_save_airgap_with_vault(
            &docs_dir.to_string_lossy(),
            Some(&vault_dir.to_string_lossy()),
            true,
            &schema,
        )
        .expect("Idempotent airgap re-enable must succeed safely");

        // Now disable airgap: must self-heal from external Vault mirror and restore campaign_01.json byte-for-byte!
        apply_save_airgap_with_vault(
            &docs_dir.to_string_lossy(),
            Some(&vault_dir.to_string_lossy()),
            false,
            &schema,
        )
        .expect("Airgap restore must self-heal from Vault mirror");

        let restored = std::fs::read(live_saves.join("campaign_01.json"))
            .expect("Original campaign save must be restored");
        assert_eq!(restored.as_slice(), original_save_bytes);

        // Immortal Secondary Vault Mirror MUST remain intact even after airgap is disabled!
        assert!(storage
            .secondary_vault_mirror
            .join("SaveSlots")
            .join("campaign_01.json")
            .exists());

        set_tree_readonly(&storage.primary_airgap_root, false);
        set_tree_readonly(&storage.secondary_vault_mirror, false);
        let _ = std::fs::remove_dir_all(&storage.primary_airgap_root);
        let _ = std::fs::remove_dir_all(&storage.sandbox_root);
        let _ = std::fs::remove_dir_all(&storage.secondary_vault_mirror);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn test_crash_stranded_airgap_recovery_from_stale_instance() {
        let base = std::env::temp_dir().join(format!(
            "sanctuary_crash_rec_{}",
            uuid::Uuid::new_v4()
        ));
        let docs_dir = base.join("UserData");
        let vault_dir = base.join("Vault");
        let live_saves = docs_dir.join("Profiles");
        std::fs::create_dir_all(&live_saves).unwrap();
        std::fs::create_dir_all(&vault_dir).unwrap();

        let payload = vec![0x42u8; 8192];
        std::fs::write(live_saves.join("slot_alpha"), &payload).unwrap();

        // Generic schema with empty save_extensions = [] (extensionless save files!)
        let schema = make_test_schema(vec!["Profiles"], vec![]);
        let storage = resolve_airgap_storage_paths(
            &docs_dir,
            Some(&vault_dir.to_string_lossy()),
        );

        apply_save_airgap_with_vault(
            &docs_dir.to_string_lossy(),
            Some(&vault_dir.to_string_lossy()),
            true,
            &schema,
        )
        .unwrap();

        // Simulate OS reboot / crashed previous app session by stamping a stale runtime instance_id
        let marker_file = storage.primary_airgap_root.join(".airgap_active.json");
        std::fs::write(
            &marker_file,
            r#"{"active":true,"instance_id":"crashed-old-os-boot-uuid","targets":["Profiles"]}"#,
        )
        .unwrap();

        let report = recover_stranded_airgap_if_needed(
            &docs_dir,
            &vault_dir.to_string_lossy(),
            &schema,
        )
        .expect("Stranded crash recovery must succeed");
        assert!(report.recovered);
        assert_eq!(
            std::fs::read(live_saves.join("slot_alpha")).unwrap(),
            payload
        );

        set_tree_readonly(&storage.primary_airgap_root, false);
        set_tree_readonly(&storage.secondary_vault_mirror, false);
        let _ = std::fs::remove_dir_all(&storage.primary_airgap_root);
        let _ = std::fs::remove_dir_all(&storage.sandbox_root);
        let _ = std::fs::remove_dir_all(&storage.secondary_vault_mirror);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn test_stage2_never_starts_countdown_on_main_menu_stream_or_empty_scratch_dir() {
        let dir = std::env::temp_dir().join(format!(
            "sanctuary_stage2_menu_guard_{}",
            uuid::Uuid::new_v4()
        ));
        let empty_scratch = dir.join("saves").join("scratch");
        std::fs::create_dir_all(&empty_scratch).unwrap();

        let scratch_subdirs = vec!["saves/scratch".to_string()];
        let initial_scratch = snapshot_scratch_files(&dir, &scratch_subdirs);
        assert!(initial_scratch.is_empty());
        assert!(
            !has_post_menu_scratch_file_activity(&dir, &scratch_subdirs, &initial_scratch, 0),
            "An empty scratch directory must NEVER count as post-menu world load activity"
        );

        let mut baseline_ram = 2_566 * 1024 * 1024u64;
        let mut baseline_disk = 120 * 1024 * 1024u64;
        let mut menu_had_focused_input = false;
        let mut menu_active_secs = 0u32;
        let mut settle_ticks = 0u32;
        let mut post_settle_input_ticks = 0u32;

        // 1. Reproduce exact live bug: game streams 3D Main Menu scene to 3,516 MB (+37%) with 31 MB disk while unfocused
        for _ in 0..5 {
            let triggered = evaluate_stage2_world_loaded(
                &Stage2TickInput {
                    dt: 1,
                    require_focus: true,
                    is_focused: false,
                    matched_process_stopped: false,
                    current_idle_seconds: 0,
                    current_ram_bytes: 3_516 * 1024 * 1024,
                    ram_diff_bytes: 2 * 1024 * 1024,
                    cumulative_disk_read_bytes: baseline_disk + 31 * 1024 * 1024,
                    disk_io_bytes_this_tick: 2 * 1024 * 1024,
                    disk_rate_mb: 2,
                    min_disk_read_mb: 75,
                    min_ram_step_percent: 20,
                    warm_cache_ram_step_percent: 35,
                    scratch_file_created: false,
                    scratch_modified_recently: false,
                },
                &mut baseline_ram,
                &mut baseline_disk,
                &mut menu_had_focused_input,
                &mut menu_active_secs,
                &mut settle_ticks,
                &mut post_settle_input_ticks,
            );
            assert!(!triggered, "Main Menu streaming while unfocused must NEVER start Stage 3");
        }
        assert!(!menu_had_focused_input);
        assert_eq!(baseline_ram, 3_516 * 1024 * 1024);

        // 2. Player focuses the Main Menu and clicks Resume/Load Game -> world streams +110 MB disk & +720 MB RAM
        let world_ram = baseline_ram + 720 * 1024 * 1024;
        let world_disk = baseline_disk + 110 * 1024 * 1024;
        let loading_screen_tick = evaluate_stage2_world_loaded(
            &Stage2TickInput {
                dt: 1,
                require_focus: true,
                is_focused: true,
                matched_process_stopped: false,
                current_idle_seconds: 0,
                current_ram_bytes: world_ram,
                ram_diff_bytes: 95 * 1024 * 1024,
                cumulative_disk_read_bytes: world_disk,
                disk_io_bytes_this_tick: 24 * 1024 * 1024,
                disk_rate_mb: 24,
                min_disk_read_mb: 75,
                min_ram_step_percent: 20,
                warm_cache_ram_step_percent: 35,
                scratch_file_created: false,
                scratch_modified_recently: false,
            },
            &mut baseline_ram,
            &mut baseline_disk,
            &mut menu_had_focused_input,
            &mut menu_active_secs,
            &mut settle_ticks,
            &mut post_settle_input_ticks,
        );
        assert!(menu_had_focused_input);
        assert!(!loading_screen_tick, "Must wait until loading screen disk burst settles");

        // 3. Mid-loading-screen lull: disk reads dip to 0 MB/s while RAM still instantiates meshes/shaders (+42 MB/s)
        //    or scratch files are still being unpacked -> MUST NOT settle or start Stage 3!
        for scratch_busy in [false, true] {
            let mid_load = evaluate_stage2_world_loaded(
                &Stage2TickInput {
                    dt: 1,
                    require_focus: true,
                    is_focused: true,
                    matched_process_stopped: false,
                    current_idle_seconds: 0,
                    current_ram_bytes: world_ram + 42 * 1024 * 1024,
                    ram_diff_bytes: if scratch_busy { 512 * 1024 } else { 42 * 1024 * 1024 },
                    cumulative_disk_read_bytes: world_disk,
                    disk_io_bytes_this_tick: 512 * 1024,
                    disk_rate_mb: 0,
                    min_disk_read_mb: 75,
                    min_ram_step_percent: 20,
                    warm_cache_ram_step_percent: 35,
                    scratch_file_created: true,
                    scratch_modified_recently: scratch_busy,
                },
                &mut baseline_ram,
                &mut baseline_disk,
                &mut menu_had_focused_input,
                &mut menu_active_secs,
                &mut settle_ticks,
                &mut post_settle_input_ticks,
            );
            assert!(!mid_load, "Mid-load RAM surges or active scratch unpacking must never start Stage 3");
            assert_eq!(settle_ticks, 0);
        }

        // 4. 2-Stage Map -> Household Lot Loading Screen:
        //    Map screen settles for 4 quiet ticks, player clicks Household (tick 4), then lot loading burst starts -> resets!
        for i in 0..4 {
            let map_tick = evaluate_stage2_world_loaded(
                &Stage2TickInput {
                    dt: 1,
                    require_focus: true,
                    is_focused: true,
                    matched_process_stopped: false,
                    current_idle_seconds: if i == 3 { 0 } else { 3 },
                    current_ram_bytes: world_ram,
                    ram_diff_bytes: 1024 * 1024,
                    cumulative_disk_read_bytes: world_disk,
                    disk_io_bytes_this_tick: 512 * 1024,
                    disk_rate_mb: 0,
                    min_disk_read_mb: 75,
                    min_ram_step_percent: 20,
                    warm_cache_ram_step_percent: 35,
                    scratch_file_created: true,
                    scratch_modified_recently: false,
                },
                &mut baseline_ram,
                &mut baseline_disk,
                &mut menu_had_focused_input,
                &mut menu_active_secs,
                &mut settle_ticks,
                &mut post_settle_input_ticks,
            );
            assert!(!map_tick, "Clicking Household on World Map must wait 1 verification tick before starting");
        }
        assert_eq!(post_settle_input_ticks, 1);

        // Lot loading screen kicks off right after clicking the Household -> resets back to waiting!
        let lot_burst = evaluate_stage2_world_loaded(
            &Stage2TickInput {
                dt: 1,
                require_focus: true,
                is_focused: true,
                matched_process_stopped: false,
                current_idle_seconds: 2,
                current_ram_bytes: world_ram + 160 * 1024 * 1024,
                ram_diff_bytes: 55 * 1024 * 1024,
                cumulative_disk_read_bytes: world_disk + 35 * 1024 * 1024,
                disk_io_bytes_this_tick: 18 * 1024 * 1024,
                disk_rate_mb: 18,
                min_disk_read_mb: 75,
                min_ram_step_percent: 20,
                warm_cache_ram_step_percent: 35,
                scratch_file_created: true,
                scratch_modified_recently: true,
            },
            &mut baseline_ram,
            &mut baseline_disk,
            &mut menu_had_focused_input,
            &mut menu_active_secs,
            &mut settle_ticks,
            &mut post_settle_input_ticks,
        );
        assert!(!lot_burst);
        assert_eq!(settle_ticks, 0);
        assert_eq!(post_settle_input_ticks, 0);

        // 5. Household lot finishes loading: 4 quiet settled ticks + live player input + 1 settled verification tick -> Stage 3 starts!
        let final_ram = world_ram + 160 * 1024 * 1024;
        let final_disk = world_disk + 35 * 1024 * 1024;
        for i in 0..5 {
            let started = evaluate_stage2_world_loaded(
                &Stage2TickInput {
                    dt: 1,
                    require_focus: true,
                    is_focused: true,
                    matched_process_stopped: false,
                    current_idle_seconds: if i >= 3 { 0 } else { 2 },
                    current_ram_bytes: final_ram,
                    ram_diff_bytes: 1024 * 1024,
                    cumulative_disk_read_bytes: final_disk,
                    disk_io_bytes_this_tick: 256 * 1024,
                    disk_rate_mb: 0,
                    min_disk_read_mb: 75,
                    min_ram_step_percent: 20,
                    warm_cache_ram_step_percent: 35,
                    scratch_file_created: true,
                    scratch_modified_recently: false,
                },
                &mut baseline_ram,
                &mut baseline_disk,
                &mut menu_had_focused_input,
                &mut menu_active_secs,
                &mut settle_ticks,
                &mut post_settle_input_ticks,
            );
            if i < 4 {
                assert!(!started);
            } else {
                assert!(started, "Stage 3 must start cleanly once world settles and player interacts in live gameplay");
            }
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_save_corruption_audit_catches_truncation_nulls_and_broken_containers() {
        let dir = std::env::temp_dir().join(format!(
            "sanctuary_save_audit_{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();

        // 1. Null-zeroed crash file -> rejected
        let null_save = dir.join("crashed_zero.bin");
        std::fs::write(&null_save, vec![0u8; 4096]).unwrap();
        assert!(audit_save_file_corruption(&null_save, None).is_err());

        // 2. Truncated JSON save (missing closing brace) -> rejected
        let bad_json = dir.join("truncated.json");
        std::fs::write(&bad_json, b"{\"player\":\"Hero\",\"inventory\":[\"sword\",\"shield\"").unwrap();
        assert!(audit_save_file_corruption(&bad_json, None).is_err());

        // 3. Valid JSON save -> accepted
        let good_json = dir.join("valid.json");
        std::fs::write(&good_json, b"{\"player\":\"Hero\",\"inventory\":[\"sword\",\"shield\"]}\n").unwrap();
        assert!(audit_save_file_corruption(&good_json, None).is_ok());

        // 4. Truncated ZIP container (PK\x03\x04 without PK\x05\x06 EOCD) -> rejected
        let bad_zip = dir.join("truncated_world.sav");
        let mut fake_zip = b"PK\x03\x04".to_vec();
        fake_zip.extend_from_slice(&[0x14; 128]);
        std::fs::write(&bad_zip, &fake_zip).unwrap();
        assert!(audit_save_file_corruption(&bad_zip, None).is_err());

        // 5. Catastrophic size collapse (< 25% of >= 4KB baseline) -> rejected
        let collapsed = dir.join("collapsed.bin");
        std::fs::write(&collapsed, &[0xAB; 512]).unwrap();
        assert!(audit_save_file_corruption(&collapsed, Some(32_768)).is_err());
        assert!(audit_save_file_corruption(&collapsed, Some(600)).is_ok());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_stage3_timer_stops_on_unfocused_idle_and_pause_menu_cheese() {
        let baseline_ram = 2_400 * 1024 * 1024u64;
        let world_ram = 3_200 * 1024 * 1024u64;
        let mut peak_world_delta = world_ram - baseline_ram;
        let mut elapsed = 0u32;
        let mut pending_idle = 0u32;
        let mut input_mask = 0u16;
        let mut ticks = 0u32;
        let mut cpu_ema = 0.0f32;
        let mut freeze_ticks = 0u32;
        let mut consecutive_active = 0u32;
        let mut loading_cooldown = 0u32;

        // 1. 10 seconds of active focused gameplay -> timer advances cleanly to 10s
        for _ in 0..10 {
            let reason = evaluate_stage3_pause_and_credit(
                &Stage3TickMetrics {
                    dt: 1,
                    matched_process_stopped: false,
                    require_focus: true,
                    is_focused: true,
                    hotkey_paused: false,
                    baseline_ram_bytes: baseline_ram,
                    current_ram_bytes: world_ram,
                    ram_diff_bytes: 6 * 1024 * 1024,
                    disk_io_bytes_this_tick: 128 * 1024,
                    current_cpu_usage: 52.0,
                    current_idle_seconds: 0,
                    max_idle_seconds: 10,
                    required_active_seconds: 120,
                },
                &mut peak_world_delta,
                &mut elapsed,
                &mut pending_idle,
                &mut input_mask,
                &mut ticks,
                &mut cpu_ema,
                &mut freeze_ticks,
                &mut consecutive_active,
                &mut loading_cooldown,
            );
            assert_eq!(reason, None);
        }
        assert_eq!(elapsed, 10);

        // 2. Normal indoor CPU dip while actively playing (`idle == 0..=2`, low RAM/Disk delta)
        //    -> MUST NOT throw a false `GAME_PAUSED`!
        for idle_s in 0..=2 {
            let reason = evaluate_stage3_pause_and_credit(
                &Stage3TickMetrics {
                    dt: 1,
                    matched_process_stopped: false,
                    require_focus: true,
                    is_focused: true,
                    hotkey_paused: false,
                    baseline_ram_bytes: baseline_ram,
                    current_ram_bytes: world_ram,
                    ram_diff_bytes: 128 * 1024,
                    disk_io_bytes_this_tick: 0,
                    current_cpu_usage: 20.0,
                    current_idle_seconds: idle_s,
                    max_idle_seconds: 10,
                    required_active_seconds: 120,
                },
                &mut peak_world_delta,
                &mut elapsed,
                &mut pending_idle,
                &mut input_mask,
                &mut ticks,
                &mut cpu_ema,
                &mut freeze_ticks,
                &mut consecutive_active,
                &mut loading_cooldown,
            );
            assert_eq!(reason, None, "Active input must never trigger false CPU-freeze pause");
        }
        assert_eq!(elapsed, 13);
        assert_eq!(freeze_ticks, 0);

        // 3. Watching an in-game interaction hands-off for 6s (`idle = 1..=6` within `max_idle_seconds: 10`)
        //    followed by resuming active input -> zero false IDLE pause and seamless cadence bridge!
        for idle_s in 1..=6 {
            let reason = evaluate_stage3_pause_and_credit(
                &Stage3TickMetrics {
                    dt: 1,
                    matched_process_stopped: false,
                    require_focus: true,
                    is_focused: true,
                    hotkey_paused: false,
                    baseline_ram_bytes: baseline_ram,
                    current_ram_bytes: world_ram,
                    ram_diff_bytes: 2 * 1024 * 1024,
                    disk_io_bytes_this_tick: 64 * 1024,
                    current_cpu_usage: 45.0,
                    current_idle_seconds: idle_s,
                    max_idle_seconds: 10,
                    required_active_seconds: 120,
                },
                &mut peak_world_delta,
                &mut elapsed,
                &mut pending_idle,
                &mut input_mask,
                &mut ticks,
                &mut cpu_ema,
                &mut freeze_ticks,
                &mut consecutive_active,
                &mut loading_cooldown,
            );
            assert_eq!(reason, None, "Short animation-watch pause must not throw false IDLE");
        }
        assert_eq!(elapsed, 16);
        assert_eq!(pending_idle, 3);

        for _ in 0..2 {
            let reason = evaluate_stage3_pause_and_credit(
                &Stage3TickMetrics {
                    dt: 1,
                    matched_process_stopped: false,
                    require_focus: true,
                    is_focused: true,
                    hotkey_paused: false,
                    baseline_ram_bytes: baseline_ram,
                    current_ram_bytes: world_ram,
                    ram_diff_bytes: 4 * 1024 * 1024,
                    disk_io_bytes_this_tick: 128 * 1024,
                    current_cpu_usage: 48.0,
                    current_idle_seconds: 0,
                    max_idle_seconds: 10,
                    required_active_seconds: 120,
                },
                &mut peak_world_delta,
                &mut elapsed,
                &mut pending_idle,
                &mut input_mask,
                &mut ticks,
                &mut cpu_ema,
                &mut freeze_ticks,
                &mut consecutive_active,
                &mut loading_cooldown,
            );
            assert_eq!(reason, None);
        }
        assert_eq!(elapsed, 21);
        assert_eq!(pending_idle, 0);

        // 4. Player presses Esc / Pause hotkey (`hotkey_paused: true`) and keeps moving mouse around the Pause Menu
        //    -> IMMEDIATELY pauses with GAME_PAUSED and credits 0 seconds!
        for _ in 0..4 {
            let esc_reason = evaluate_stage3_pause_and_credit(
                &Stage3TickMetrics {
                    dt: 1,
                    matched_process_stopped: false,
                    require_focus: true,
                    is_focused: true,
                    hotkey_paused: true,
                    baseline_ram_bytes: baseline_ram,
                    current_ram_bytes: world_ram,
                    ram_diff_bytes: 6 * 1024 * 1024,
                    disk_io_bytes_this_tick: 64 * 1024,
                    current_cpu_usage: 40.0,
                    current_idle_seconds: 0, // moving mouse inside Esc menu!
                    max_idle_seconds: 10,
                    required_active_seconds: 120,
                },
                &mut peak_world_delta,
                &mut elapsed,
                &mut pending_idle,
                &mut input_mask,
                &mut ticks,
                &mut cpu_ema,
                &mut freeze_ticks,
                &mut consecutive_active,
                &mut loading_cooldown,
            );
            assert_eq!(esc_reason.as_deref(), Some("GAME_PAUSED"));
        }
        assert_eq!(elapsed, 21);

        // 5. Player goes hands-off past `max_idle_seconds: 10` -> wipes buffered pending_idle to 0 and flags IDLE!
        for idle_s in 4..=11 {
            let reason = evaluate_stage3_pause_and_credit(
                &Stage3TickMetrics {
                    dt: 1,
                    matched_process_stopped: false,
                    require_focus: true,
                    is_focused: true,
                    hotkey_paused: false,
                    baseline_ram_bytes: baseline_ram,
                    current_ram_bytes: world_ram,
                    ram_diff_bytes: 4 * 1024 * 1024,
                    disk_io_bytes_this_tick: 128 * 1024,
                    current_cpu_usage: 44.0,
                    current_idle_seconds: idle_s,
                    max_idle_seconds: 10,
                    required_active_seconds: 120,
                },
                &mut peak_world_delta,
                &mut elapsed,
                &mut pending_idle,
                &mut input_mask,
                &mut ticks,
                &mut cpu_ema,
                &mut freeze_ticks,
                &mut consecutive_active,
                &mut loading_cooldown,
            );
            assert_eq!(elapsed, 21);
            if idle_s <= 10 {
                assert_eq!(reason, None);
            } else {
                assert_eq!(reason.as_deref(), Some("IDLE"));
                assert_eq!(pending_idle, 0);
            }
        }

        // 6. Alt-tabbing / unfocused stops immediately and discards buffered grace seconds
        let _ = evaluate_stage3_pause_and_credit(
            &Stage3TickMetrics {
                dt: 1,
                matched_process_stopped: false,
                require_focus: true,
                is_focused: true,
                hotkey_paused: false,
                baseline_ram_bytes: baseline_ram,
                current_ram_bytes: world_ram,
                ram_diff_bytes: 4 * 1024 * 1024,
                disk_io_bytes_this_tick: 128 * 1024,
                current_cpu_usage: 44.0,
                current_idle_seconds: 5,
                max_idle_seconds: 10,
                required_active_seconds: 120,
            },
            &mut peak_world_delta,
            &mut elapsed,
            &mut pending_idle,
            &mut input_mask,
            &mut ticks,
            &mut cpu_ema,
            &mut freeze_ticks,
            &mut consecutive_active,
            &mut loading_cooldown,
        );
        assert_eq!(pending_idle, 1);
        let unfocused_reason = evaluate_stage3_pause_and_credit(
            &Stage3TickMetrics {
                dt: 1,
                matched_process_stopped: false,
                require_focus: true,
                is_focused: false,
                hotkey_paused: false,
                baseline_ram_bytes: baseline_ram,
                current_ram_bytes: world_ram,
                ram_diff_bytes: 4 * 1024 * 1024,
                disk_io_bytes_this_tick: 128 * 1024,
                current_cpu_usage: 44.0,
                current_idle_seconds: 0,
                max_idle_seconds: 10,
                required_active_seconds: 120,
            },
            &mut peak_world_delta,
            &mut elapsed,
            &mut pending_idle,
            &mut input_mask,
            &mut ticks,
            &mut cpu_ema,
            &mut freeze_ticks,
            &mut consecutive_active,
            &mut loading_cooldown,
        );
        assert_eq!(unfocused_reason.as_deref(), Some("UNFOCUSED"));
        assert_eq!(pending_idle, 0);
        assert_eq!(elapsed, 21);

        // 7. Hands-off frozen simulation (`idle >= 3`, static RAM/Disk, `< active_cpu_ema * 0.45` for 3 ticks)
        //    -> catches GAME_PAUSED and discards pending_idle!
        freeze_ticks = 0;
        let mut modal_pause_reason = None;
        for idle_s in 4..=6 {
            modal_pause_reason = evaluate_stage3_pause_and_credit(
                &Stage3TickMetrics {
                    dt: 1,
                    matched_process_stopped: false,
                    require_focus: true,
                    is_focused: true,
                    hotkey_paused: false,
                    baseline_ram_bytes: baseline_ram,
                    current_ram_bytes: world_ram,
                    ram_diff_bytes: 128 * 1024,
                    disk_io_bytes_this_tick: 0,
                    current_cpu_usage: 14.0,
                    current_idle_seconds: idle_s,
                    max_idle_seconds: 10,
                    required_active_seconds: 120,
                },
                &mut peak_world_delta,
                &mut elapsed,
                &mut pending_idle,
                &mut input_mask,
                &mut ticks,
                &mut cpu_ema,
                &mut freeze_ticks,
                &mut consecutive_active,
                &mut loading_cooldown,
            );
        }
        assert_eq!(modal_pause_reason.as_deref(), Some("GAME_PAUSED"));
        assert_eq!(pending_idle, 0);
        assert_eq!(elapsed, 21);

        // 8. Heavy secondary lot/zone travel loading burst mid-test -> pauses with LOADING_WORLD
        let zone_load_reason = evaluate_stage3_pause_and_credit(
            &Stage3TickMetrics {
                dt: 1,
                matched_process_stopped: false,
                require_focus: true,
                is_focused: true,
                hotkey_paused: false,
                baseline_ram_bytes: baseline_ram,
                current_ram_bytes: world_ram,
                ram_diff_bytes: 32 * 1024 * 1024,
                disk_io_bytes_this_tick: 28 * 1024 * 1024,
                current_cpu_usage: 55.0,
                current_idle_seconds: 0,
                max_idle_seconds: 10,
                required_active_seconds: 120,
            },
            &mut peak_world_delta,
            &mut elapsed,
            &mut pending_idle,
            &mut input_mask,
            &mut ticks,
            &mut cpu_ema,
            &mut freeze_ticks,
            &mut consecutive_active,
            &mut loading_cooldown,
        );
        assert_eq!(zone_load_reason.as_deref(), Some("LOADING_WORLD"));
        loading_cooldown = 0;

        // 9. Resuming genuine active gameplay clears freeze_ticks and increments cleanly
        let resume_reason = evaluate_stage3_pause_and_credit(
            &Stage3TickMetrics {
                dt: 1,
                matched_process_stopped: false,
                require_focus: true,
                is_focused: true,
                hotkey_paused: false,
                baseline_ram_bytes: baseline_ram,
                current_ram_bytes: world_ram,
                ram_diff_bytes: 6 * 1024 * 1024,
                disk_io_bytes_this_tick: 128 * 1024,
                current_cpu_usage: 48.0,
                current_idle_seconds: 0,
                max_idle_seconds: 10,
                required_active_seconds: 120,
            },
            &mut peak_world_delta,
            &mut elapsed,
            &mut pending_idle,
            &mut input_mask,
            &mut ticks,
            &mut cpu_ema,
            &mut freeze_ticks,
            &mut consecutive_active,
            &mut loading_cooldown,
        );
        assert_eq!(resume_reason, None);
        assert_eq!(elapsed, 22);
    }

    #[test]
    fn test_configure_lab_test_save_accepts_external_file_paths_and_folder_imports() {
        let base = std::env::temp_dir().join(format!(
            "sanctuary_save_import_test_{}",
            uuid::Uuid::new_v4()
        ));
        let docs_dir = base.join("UserData");
        let ext_backup_dir = base.join("ExternalBackupSaves");
        std::fs::create_dir_all(&docs_dir).unwrap();
        std::fs::create_dir_all(&ext_backup_dir).unwrap();

        let slot_a = ext_backup_dir.join("Slot_Alpha.json");
        let slot_a_rev = ext_backup_dir.join("Slot_Alpha.json.ver0");
        let slot_b = ext_backup_dir.join("Slot_Beta.json");
        std::fs::write(&slot_a, b"{\"slot\":\"alpha\"}").unwrap();
        std::fs::write(&slot_a_rev, b"{\"slot\":\"alpha_rev0\"}").unwrap();
        std::fs::write(&slot_b, b"{\"slot\":\"beta\"}").unwrap();

        let schema = make_test_schema(vec!["SaveSlots"], vec![".json"]);
        let storage = resolve_airgap_storage_paths(&docs_dir, None);

        let status = configure_lab_test_save_internal(
            &docs_dir.to_string_lossy(),
            "import_to_live_saves",
            None,
            Some(vec![
                slot_a.to_string_lossy().to_string(),
                slot_b.to_string_lossy().to_string(),
            ]),
            &schema,
        )
        .expect("import_to_live_saves with external_file_paths must succeed");

        assert!(status.has_test_save);
        assert_eq!(status.available_live_saves.len(), 2);
        assert!(docs_dir
            .join("SaveSlots")
            .join("Slot_Alpha.json.ver0")
            .exists());
        assert!(storage
            .secondary_vault_mirror
            .join("SaveSlots")
            .join("Slot_Alpha.json")
            .exists());

        set_tree_readonly(&storage.primary_airgap_root, false);
        set_tree_readonly(&storage.secondary_vault_mirror, false);
        let _ = std::fs::remove_dir_all(&storage.primary_airgap_root);
        let _ = std::fs::remove_dir_all(&storage.sandbox_root);
        let _ = std::fs::remove_dir_all(&storage.secondary_vault_mirror);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn test_lab_deploy_stages_only_selected_mod_and_atomic_twin_never_collection_siblings() {
        let base = std::env::temp_dir().join(format!(
            "sanctuary_lab_single_mod_test_{}",
            uuid::Uuid::new_v4()
        ));
        let vault_dir = base.join("Vault");
        let vault_mods = crate::utils::get_vault_mods_lane(&vault_dir.to_string_lossy());
        let pack_dir = vault_mods.join("Garden Collection Pack");
        let live_mods = base.join("LiveMods");
        std::fs::create_dir_all(&pack_dir).unwrap();
        std::fs::create_dir_all(&live_mods).unwrap();

        let target_pkg = pack_dir.join("Juniper_Short.pkg");
        let target_twin = pack_dir.join("Juniper_Short.script");
        let sibling_a = pack_dir.join("Garden_Gate.pkg");
        let sibling_b = pack_dir.join("Picnic_Table.pkg");
        std::fs::write(&target_pkg, b"juniper_mesh").unwrap();
        std::fs::write(&target_twin, b"juniper_logic").unwrap();
        std::fs::write(&sibling_a, b"gate_mesh").unwrap();
        std::fs::write(&sibling_b, b"table_mesh").unwrap();

        let schema_json = serde_json::json!({
            "id": "unit_test_engine",
            "game_id": "unit_test_engine",
            "display_name": "Unit Test Engine",
            "supported_extensions": [".pkg", ".script"]
        });
        let schema: Option<crate::schema::GameSchema> =
            Some(serde_json::from_value(schema_json).unwrap());

        let linked = deploy_single_mod_to_live_sync(
            "Garden Collection Pack/Juniper_Short.pkg",
            None,
            &[],
            false,
            &live_mods.to_string_lossy(),
            &vault_dir.to_string_lossy(),
            &schema,
        )
        .expect("single mod lab deploy should succeed");

        assert_eq!(
            linked.len(),
            2,
            "Expected ONLY Juniper_Short.pkg + Juniper_Short.script twin, got: {:?}",
            linked
        );
        assert!(linked.iter().any(|p| p.ends_with("Juniper_Short.pkg")));
        assert!(linked.iter().any(|p| p.ends_with("Juniper_Short.script")));
        assert!(!linked.iter().any(|p| p.contains("Garden_Gate")));
        assert!(!linked.iter().any(|p| p.contains("Picnic_Table")));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn test_safe_wipe_mods_dir_clears_subfolders_metadata_and_rescues_real_files() {
        let base = std::env::temp_dir().join(format!(
            "sanctuary_wipe_mods_test_{}",
            uuid::Uuid::new_v4()
        ));
        let vault_dir = base.join("Vault");
        let live_mods = base.join("mods");
        let nested_mod_dir = live_mods.join("SubFolderMod");
        std::fs::create_dir_all(&vault_dir).unwrap();
        std::fs::create_dir_all(&nested_mod_dir).unwrap();

        std::fs::write(
            live_mods.join(".sanctuary_deployed_links.json"),
            b"[\"old_link\"]",
        )
        .unwrap();
        std::fs::write(live_mods.join("Manifest.cfg"), b"Priority 500").unwrap();
        std::fs::write(nested_mod_dir.join("RealNestedMod.pkg"), b"real_mod_payload").unwrap();
        std::fs::write(nested_mod_dir.join("mod_settings.cfg"), b"setting=true").unwrap();

        let schema_json = serde_json::json!({
            "id": "unit_test_engine",
            "game_id": "unit_test_engine",
            "display_name": "Unit Test Engine",
            "supported_extensions": [".pkg"],
            "paths": {
                "manifest_file": "Manifest.cfg"
            },
            "load_order": {
                "strategy": "folder_priority"
            }
        });
        let schema: Option<crate::schema::GameSchema> =
            Some(serde_json::from_value(schema_json).unwrap());

        crate::utils::safe_wipe_mods_dir_with_vault(
            &live_mods,
            Some(&vault_dir.to_string_lossy()),
            &schema,
        );

        assert!(
            !live_mods.join(".sanctuary_deployed_links.json").exists(),
            "Internal deployment JSON must be removed during Vault Lockdown"
        );
        assert!(
            !nested_mod_dir.exists(),
            "Subfolders inside mods directory must be evacuated and removed during Vault Lockdown"
        );
        assert!(
            live_mods.join("Manifest.cfg").exists(),
            "Root schema manifest file must remain intact"
        );
        let vault_mods = crate::utils::get_vault_mods_lane(&vault_dir.to_string_lossy());
        assert!(
            vault_mods.join("SubFolderMod").join("RealNestedMod.pkg").exists(),
            "Real nested mod file must be rescued into Vault/Mods"
        );
        assert!(
            vault_mods.join("SubFolderMod").join("mod_settings.cfg").exists(),
            "Nested user config file must also be preserved in Vault/Mods"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn test_homestead_sandbox_save_verifies_write_then_rewinds_to_pristine_airgapped_baseline() {
        let base = std::env::temp_dir().join(format!(
            "sanctuary_immutable_homestead_save_{}",
            uuid::Uuid::new_v4()
        ));
        let docs_dir = base.join("UserData");
        let vault_dir = base.join("Vault");
        let live_saves = docs_dir.join("SaveSlots");
        std::fs::create_dir_all(&live_saves).unwrap();
        std::fs::create_dir_all(&vault_dir).unwrap();

        let pristine_save_bytes =
            b"{\"world\":\"CleanHomesteadWorld\",\"tick\":100,\"mod_taint\":false}\n";
        std::fs::write(live_saves.join("Slot_01.json"), pristine_save_bytes).unwrap();

        let schema = make_test_schema(vec!["SaveSlots"], vec![".json"]);
        let storage = resolve_airgap_storage_paths(&docs_dir, Some(&vault_dir.to_string_lossy()));

        // 1. User clones `Slot_01.json` as their Homestead test save
        let configured = configure_lab_test_save_internal(
            &docs_dir.to_string_lossy(),
            "copy_live_save",
            Some("Slot_01.json".to_string()),
            None,
            &schema,
        )
        .expect("copy_live_save must succeed");
        assert!(configured.has_test_save);

        // 2. Test #1 launches (`enable = true`): mounts a disposable writable copy in `docs_dir/SaveSlots`
        apply_save_airgap_with_vault(
            &docs_dir.to_string_lossy(),
            Some(&vault_dir.to_string_lossy()),
            true,
            &schema,
        )
        .expect("Airgap enable for Test #1 must succeed");

        let working_slot = live_saves.join("Slot_01.json");
        let golden_slot = storage.sandbox_root.join("SaveSlots").join("Slot_01.json");
        assert_eq!(std::fs::read(&working_slot).unwrap(), pristine_save_bytes);
        assert_eq!(std::fs::read(&golden_slot).unwrap(), pristine_save_bytes);

        // 3. During Stage 4 (`AWAITING_SAVE`), the game saves over `working_slot` (and even drops an extra Save-As file)
        let mutated_test1_bytes =
            b"{\"world\":\"CleanHomesteadWorld\",\"tick\":940,\"mod_taint\":true,\"injected_items\":42}\n";
        std::fs::write(&working_slot, mutated_test1_bytes).unwrap();
        std::fs::write(
            live_saves.join("Slot_99_ExtraSaveAs.json"),
            b"{\"extra\":true}\n",
        )
        .unwrap();

        // Stage 4 save serialization audit succeeds on the real in-engine save write...
        assert!(audit_save_file_corruption(&working_slot, Some(pristine_save_bytes.len() as u64)).is_ok());

        // ...and on teardown (`enable = false`), the mutated working copy is DISCARDED while the
        // Homestead test save remains 100% byte-for-byte identical to the pristine airgapped version!
        apply_save_airgap_with_vault(
            &docs_dir.to_string_lossy(),
            Some(&vault_dir.to_string_lossy()),
            false,
            &schema,
        )
        .expect("Airgap teardown after Test #1 must rewind disposable save");

        assert_eq!(
            std::fs::read(&golden_slot).unwrap().as_slice(),
            pristine_save_bytes,
            "Golden Homestead baseline save must NEVER retain test mutations"
        );
        assert!(
            !storage
                .sandbox_root
                .join("SaveSlots")
                .join("Slot_99_ExtraSaveAs.json")
                .exists(),
            "Extra test-time Save-As files must not pollute the Homestead baseline"
        );
        assert_eq!(
            std::fs::read(live_saves.join("Slot_01.json"))
                .unwrap()
                .as_slice(),
            pristine_save_bytes,
            "User's normal live save must also be restored byte-for-byte"
        );

        // 4. Test #2 launches with a broken mod that corrupts `working_slot` on save -> teardown STILL keeps Homestead save clean!
        apply_save_airgap_with_vault(
            &docs_dir.to_string_lossy(),
            Some(&vault_dir.to_string_lossy()),
            true,
            &schema,
        )
        .expect("Airgap enable for Test #2 must mount pristine Homestead save again");
        assert_eq!(
            std::fs::read(&working_slot).unwrap().as_slice(),
            pristine_save_bytes,
            "Test #2 must start from the untouched pristine Homestead save"
        );

        std::fs::write(&working_slot, vec![0u8; 4096]).unwrap(); // catastrophic null-zeroed crash write!
        assert!(audit_save_file_corruption(&working_slot, Some(pristine_save_bytes.len() as u64)).is_err());

        apply_save_airgap_with_vault(
            &docs_dir.to_string_lossy(),
            Some(&vault_dir.to_string_lossy()),
            false,
            &schema,
        )
        .expect("Airgap teardown after corrupted Test #2 must discard corrupted working copy");

        assert_eq!(
            std::fs::read(&golden_slot).unwrap().as_slice(),
            pristine_save_bytes,
            "Even after a save-corrupting mod failure, Homestead test save remains 100% uncorrupted!"
        );

        set_tree_readonly(&storage.primary_airgap_root, false);
        set_tree_readonly(&storage.sandbox_root, false);
        set_tree_readonly(&storage.secondary_vault_mirror, false);
        let _ = std::fs::remove_dir_all(&storage.primary_airgap_root);
        let _ = std::fs::remove_dir_all(&storage.sandbox_root);
        let _ = std::fs::remove_dir_all(&storage.secondary_vault_mirror);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn test_scan_logs_sync_ignores_stale_logs_and_stage3_honors_schema_max_idle_seconds() {
        let dir = std::env::temp_dir().join(format!(
            "sanctuary_lab_mtime_and_idle_{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();

        let schema: Option<crate::schema::GameSchema> = Some(
            serde_json::from_value(serde_json::json!({
                "id": "unit_test_engine",
                "game_id": "unit_test_engine",
                "display_name": "Unit Test Engine",
                "exception_logs": [{ "starts_with": "lastException", "ends_with": ".txt" }]
            }))
            .unwrap(),
        );

        let log_path = dir.join("lastException.txt");
        std::fs::write(&log_path, b"Exception: Bad script call").unwrap();

        let now_secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let stale_ft = filetime::FileTime::from_unix_time((now_secs - 120) as i64, 0);
        filetime::set_file_mtime(&log_path, stale_ft).unwrap();

        // Pre-session log older than started_at_epoch must be ignored
        assert_eq!(
            scan_logs_sync(&dir, &schema, Some(now_secs)),
            None,
            "Stale exception logs written before Lab session started must be ignored"
        );

        // Fresh log written during session must be caught
        let fresh_ft = filetime::FileTime::from_unix_time((now_secs + 5) as i64, 0);
        filetime::set_file_mtime(&log_path, fresh_ft).unwrap();
        let caught = scan_logs_sync(&dir, &schema, Some(now_secs));
        assert!(
            caught.is_some(),
            "Fresh exception log modified >= session start must be detected"
        );

        // Schema max_idle_seconds = 25 must be honored beyond legacy (8, 12) clamp
        let baseline_ram = 2_000 * 1024 * 1024u64;
        let world_ram = 2_600 * 1024 * 1024u64;
        let mut peak_delta = world_ram - baseline_ram;
        let mut elapsed = 0u32;
        let mut pending_idle = 0u32;
        let mut input_mask = 0u16;
        let mut ticks = 0u32;
        let mut cpu_ema = 30.0f32;
        let mut freeze_ticks = 0u32;
        let mut consecutive_active = 0u32;
        let mut cooldown = 0u32;

        let mid_idle_reason = evaluate_stage3_pause_and_credit(
            &Stage3TickMetrics {
                dt: 1,
                matched_process_stopped: false,
                require_focus: true,
                is_focused: true,
                hotkey_paused: false,
                baseline_ram_bytes: baseline_ram,
                current_ram_bytes: world_ram,
                ram_diff_bytes: 2 * 1024 * 1024,
                disk_io_bytes_this_tick: 128 * 1024,
                current_cpu_usage: 30.0,
                current_idle_seconds: 18,
                max_idle_seconds: 25,
                required_active_seconds: 120,
            },
            &mut peak_delta,
            &mut elapsed,
            &mut pending_idle,
            &mut input_mask,
            &mut ticks,
            &mut cpu_ema,
            &mut freeze_ticks,
            &mut consecutive_active,
            &mut cooldown,
        );
        assert_eq!(
            mid_idle_reason, None,
            "Schema max_idle_seconds=25 must allow idle=18 without legacy clamp(8,12)"
        );

        let over_idle_reason = evaluate_stage3_pause_and_credit(
            &Stage3TickMetrics {
                dt: 1,
                matched_process_stopped: false,
                require_focus: true,
                is_focused: true,
                hotkey_paused: false,
                baseline_ram_bytes: baseline_ram,
                current_ram_bytes: world_ram,
                ram_diff_bytes: 2 * 1024 * 1024,
                disk_io_bytes_this_tick: 128 * 1024,
                current_cpu_usage: 30.0,
                current_idle_seconds: 26,
                max_idle_seconds: 25,
                required_active_seconds: 120,
            },
            &mut peak_delta,
            &mut elapsed,
            &mut pending_idle,
            &mut input_mask,
            &mut ticks,
            &mut cpu_ema,
            &mut freeze_ticks,
            &mut consecutive_active,
            &mut cooldown,
        );
        assert_eq!(over_idle_reason.as_deref(), Some("IDLE"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}

mod blast_chamber_27_presets_tests {
    use super::*;
    use crate::commands::deployment::differential_vfs::{
        reconcile_routed_deployment, reconcile_vfs_deployment_with_live_root, DeploymentPlan,
    };
    use crate::commands::deployment::launcher::inspect_anticheat_preflight_sync;
    use crate::commands::deployment::playset_deploy::{
        disarm_to_pure_vanilla_sync, resolve_route_for_file,
    };
    use crate::commands::game_info::capture_or_verify_vanilla_baseline_sync;
    use crate::commands::state_ops::validate_workspace_coordinate_isolation;
    use crate::schema::GameSchema;
    use crate::state::WorkspaceConfig;
    use std::collections::{BTreeMap, HashMap};
    use std::path::Path;

    fn hash_file_tree(root: &Path) -> BTreeMap<String, String> {
        let mut tree = BTreeMap::new();
        if !root.exists() {
            return tree;
        }
        for entry in walkdir::WalkDir::new(root)
            .follow_links(false)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            let p = entry.path();
            if p == root {
                continue;
            }
            let is_link = crate::utils::is_symlink_or_reparse_point(p);
            if !is_link && entry.file_type().is_dir() {
                continue;
            }
            let Ok(rel) = p.strip_prefix(root) else {
                continue;
            };
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            let digest = if is_link {
                format!("SYMLINK:{:?}", std::fs::read_link(p).ok())
            } else {
                crate::utils::calculate_hash(p).unwrap_or_else(|e| format!("ERR:{}", e))
            };
            tree.insert(rel_str, digest);
        }
        tree
    }

    fn infer_mods_subdir_under_live_root(schema: &GameSchema) -> Option<String> {
        let raw_mod_dir = schema
            .paths
            .default_mod_dir_windows
            .trim()
            .replace('\\', "/");
        if raw_mod_dir.is_empty() {
            return None;
        }
        let lower = raw_mod_dir.to_ascii_lowercase();
        if lower.contains("%userprofile%")
            || lower.contains("%appdata%")
            || lower.contains("%localappdata%")
            || lower.contains("/documents/")
        {
            return None;
        }
        if let Some(folders) = &schema.install_folder_names {
            for folder in folders {
                let needle = format!("/{}/", folder.trim().to_ascii_lowercase());
                if let Some(pos) = lower.find(&needle) {
                    let after = &raw_mod_dir[pos + needle.len()..];
                    let trimmed = after.trim_matches('/');
                    return Some(trimmed.to_string());
                }
                let end_needle = format!("/{}", folder.trim().to_ascii_lowercase());
                if lower.ends_with(&end_needle) {
                    return Some(String::new());
                }
            }
        }
        if let Some(pos) = lower.find("/steamapps/common/") {
            let after_common = &raw_mod_dir[pos + "/steamapps/common/".len()..];
            let mut parts = after_common.splitn(2, '/');
            let _game_root_seg = parts.next()?;
            let rest = parts.next().unwrap_or("").trim_matches('/');
            return Some(rest.to_string());
        }
        None
    }

    #[test]
    fn test_cartographer_blocks_overlapping_vault_live_mods_and_docs_coordinates() {
        let base = std::env::temp_dir().join(format!(
            "sanctuary_coord_guard_{}",
            uuid::Uuid::new_v4()
        ));
        let game_dir = base.join("GameRoot");
        let mods_dir = game_dir.join("Mods");
        let docs_dir = base.join("UserDocs");
        let clean_vault = base.join("IsolatedVault");
        std::fs::create_dir_all(&mods_dir).unwrap();
        std::fs::create_dir_all(&docs_dir).unwrap();
        std::fs::create_dir_all(&clean_vault).unwrap();

        // 1. Valid airgapped setup must pass
        let valid_ws = WorkspaceConfig {
            id: "test".into(),
            live_path: game_dir.to_string_lossy().into_owned(),
            mods_path: mods_dir.to_string_lossy().into_owned(),
            docs_path: Some(docs_dir.to_string_lossy().into_owned()),
            vault_path: clean_vault.to_string_lossy().into_owned(),
            master_vault_path: Some(clean_vault.to_string_lossy().into_owned()),
            ..Default::default()
        };
        validate_workspace_coordinate_isolation(&valid_ws)
            .expect("isolated Vault coordinates must pass");

        // 2. Vault nested inside GameRoot must be rejected
        let mut bad_vault_in_live = valid_ws.clone();
        let nested_vault = game_dir.join("MyVaultInsideGame");
        std::fs::create_dir_all(&nested_vault).unwrap();
        bad_vault_in_live.vault_path = nested_vault.to_string_lossy().into_owned();
        assert!(validate_workspace_coordinate_isolation(&bad_vault_in_live).is_err());

        // 3. mods_path nested inside Vault must be rejected
        let mut bad_mods_in_vault = valid_ws.clone();
        let nested_mods = clean_vault.join("LiveTarget");
        std::fs::create_dir_all(&nested_mods).unwrap();
        bad_mods_in_vault.mods_path = nested_mods.to_string_lossy().into_owned();
        assert!(validate_workspace_coordinate_isolation(&bad_mods_in_vault).is_err());

        // 4. docs_path equal to live_path must be rejected
        let mut bad_docs_eq_live = valid_ws.clone();
        bad_docs_eq_live.docs_path = Some(game_dir.to_string_lossy().into_owned());
        assert!(validate_workspace_coordinate_isolation(&bad_docs_eq_live).is_err());

        let _ = crate::utils::remove_dir_all_clearing_readonly(&base);
    }

    #[test]
    fn test_shared_subfolder_vanilla_baseline_protects_data_folder_even_if_shared_flag_unset() {
        let base = std::env::temp_dir().join(format!(
            "sanctuary_shared_data_guard_{}",
            uuid::Uuid::new_v4()
        ));
        let live_root = base.join("GameRoot");
        let data_dir = live_root.join("Data");
        let vault_dir = base.join("Vault");
        let vault_mods = vault_dir.join("Mods");
        std::fs::create_dir_all(data_dir.join("Textures")).unwrap();
        std::fs::create_dir_all(&vault_mods).unwrap();

        // Seed 25GB-equivalent vanilla master & archive files inside GameRoot/Data (with NO .exe inside Data/)
        std::fs::write(live_root.join("EngineGame.exe"), b"MZ_FAKE_ENGINE_BINARY").unwrap();
        std::fs::write(data_dir.join("BaseMaster.esm"), b"TES4_VANILLA_MASTER").unwrap();
        std::fs::write(
            data_dir.join("Textures").join("VanillaWorld.bsa"),
            b"BSA0_VANILLA_TEXTURES",
        )
        .unwrap();
        let pre_snapshot = hash_file_tree(&live_root);

        // Deliberately misconfigured custom schema with mods_dir_is_shared_with_vanilla = false!
        let custom_schema: Option<GameSchema> = Some(
            serde_json::from_value(serde_json::json!({
                "id": "misconfigured_data_schema",
                "game_id": "misconfigured_data_schema",
                "executable_names": ["EngineGame.exe"],
                "extensions": { "supported": [".esp", ".esm", ".bsa"] },
                "constraints": { "mods_dir_is_shared_with_vanilla": false }
            }))
            .unwrap(),
        );

        let vp = vault_dir.to_string_lossy().to_string();
        capture_or_verify_vanilla_baseline_sync(
            &live_root.to_string_lossy(),
            &vp,
            None,
            &custom_schema,
            false,
        )
        .expect("capture baseline");

        // Deploy 1 mod into Data/, then deploy empty plan (purge)
        let mod_esp = vault_mods.join("QuestExpansion.esp");
        std::fs::write(&mod_esp, b"TES4_MOD_QUEST").unwrap();
        let mut plan1 = DeploymentPlan::default();
        assert!(plan1.record_vfs_file(
            mod_esp,
            data_dir.join("QuestExpansion.esp"),
            false,
            false,
            true,
            &data_dir,
        ));
        let deployed = reconcile_vfs_deployment_with_live_root(
            &data_dir,
            &vp,
            &vault_mods,
            &custom_schema,
            false,
            Some(&live_root),
            &plan1,
        );
        crate::utils::set_vault_kv(
            &vp,
            "deployed_links",
            &serde_json::to_string(&deployed).unwrap(),
        );
        assert!(data_dir.join("QuestExpansion.esp").exists());

        // Purge with empty plan: BaseMaster.esm & VanillaWorld.bsa MUST NOT be moved to _Generated_Outputs or Vault!
        let empty_plan = DeploymentPlan::default();
        let _ = reconcile_vfs_deployment_with_live_root(
            &data_dir,
            &vp,
            &vault_mods,
            &custom_schema,
            false,
            Some(&live_root),
            &empty_plan,
        );
        let _ = std::fs::remove_file(data_dir.join(".sanctuary_deploy_journal.jsonl"));

        assert_eq!(hash_file_tree(&live_root), pre_snapshot);
        assert!(!vault_mods.join("BaseMaster.esm").exists());
        assert!(!vault_mods.join("_Generated_Outputs").exists());

        let _ = crate::utils::remove_dir_all_clearing_readonly(&base);
    }

    #[test]
    fn test_multi_segment_wildcard_save_airgap_protects_nested_account_profiles() {
        let base = std::env::temp_dir().join(format!(
            "sanctuary_nested_wildcard_airgap_{}",
            uuid::Uuid::new_v4()
        ));
        let docs_dir = base.join("UserData");
        let vault_dir = base.join("Vault");
        let acct_a = docs_dir.join("Profiles").join("A1B2C3D4");
        let acct_b = docs_dir.join("Profiles").join("F9E8D7C6");
        std::fs::create_dir_all(&acct_a).unwrap();
        std::fs::create_dir_all(&acct_b).unwrap();
        std::fs::create_dir_all(&vault_dir).unwrap();

        std::fs::write(docs_dir.join("settings.xml"), b"<video>ultra</video>").unwrap();
        std::fs::write(acct_a.join("SRDR30000"), b"CAMPAIGN_SAVE_ACCT_A").unwrap();
        std::fs::write(acct_b.join("SRDR30001"), b"CAMPAIGN_SAVE_ACCT_B").unwrap();
        let pre_docs = hash_file_tree(&docs_dir);

        let schema: Option<GameSchema> = Some(
            serde_json::from_value(serde_json::json!({
                "id": "multi_wildcard_test",
                "game_id": "multi_wildcard_test",
                "time_capsule": {
                    "save_airgap_targets": ["Profiles/*"]
                }
            }))
            .unwrap(),
        );

        let vp = vault_dir.to_string_lossy().to_string();
        apply_save_airgap_with_vault(&docs_dir.to_string_lossy(), Some(&vp), true, &schema)
            .unwrap();

        // Non-save root settings.xml stays untouched, while both dynamic account folders are cleanly evacuated!
        assert!(docs_dir.join("settings.xml").exists());
        assert!(!acct_a.join("SRDR30000").exists());
        assert!(!acct_b.join("SRDR30001").exists());
        std::fs::write(acct_a.join("SRDR30099"), b"DISPOSABLE_SANDBOX_SAVE").unwrap();

        apply_save_airgap_with_vault(&docs_dir.to_string_lossy(), Some(&vp), false, &schema)
            .unwrap();
        assert_eq!(hash_file_tree(&docs_dir), pre_docs);

        let storage = resolve_airgap_storage_paths(&docs_dir, Some(&vp));
        set_tree_readonly(&storage.primary_airgap_root, false);
        set_tree_readonly(&storage.secondary_vault_mirror, false);
        let _ = std::fs::remove_dir_all(&storage.primary_airgap_root);
        let _ = std::fs::remove_dir_all(&storage.sandbox_root);
        let _ = std::fs::remove_dir_all(&storage.secondary_vault_mirror);
        let _ = crate::utils::remove_dir_all_clearing_readonly(&base);
    }

    #[test]
    fn test_all_27_presets_blast_chamber_zero_data_loss_and_anticheat_invariants() {
        let fixture_path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join("all_27_presets.json");
        let raw_json = std::fs::read_to_string(&fixture_path)
            .expect("read src-tauri/tests/fixtures/all_27_presets.json");
        let presets: HashMap<String, GameSchema> =
            serde_json::from_str(&raw_json).expect("deserialize all 27 presets into GameSchema");
        assert_eq!(presets.len(), 27, "Blast Chamber must soak all 27 engine presets");

        let mut sorted_keys: Vec<String> = presets.keys().cloned().collect();
        sorted_keys.sort();

        let root_sandbox = std::env::temp_dir().join(format!(
            "sanctuary_blast_chamber_27_{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root_sandbox).unwrap();

        for preset_key in &sorted_keys {
            let schema = presets.get(preset_key).unwrap().clone();
            let schema_opt = Some(schema.clone());
            let case_root = root_sandbox.join(preset_key);
            let live_root = case_root.join("GameRoot");
            let docs_dir = case_root.join("UserData");
            let vault_dir = case_root.join("IsolatedVault").join(preset_key);
            let vault_mods = vault_dir.join("Mods");
            std::fs::create_dir_all(&live_root).unwrap();
            std::fs::create_dir_all(&docs_dir).unwrap();
            std::fs::create_dir_all(&vault_mods).unwrap();

            // 1. Determine realistic mods_dir (inside GameRoot vs dedicated external UserData/Mods)
            let mods_dir = match infer_mods_subdir_under_live_root(&schema) {
                Some(rel_sub) if rel_sub.is_empty() => live_root.clone(),
                Some(rel_sub) => live_root.join(rel_sub.replace('/', std::path::MAIN_SEPARATOR_STR)),
                None => docs_dir.join("Mods"),
            };
            std::fs::create_dir_all(&mods_dir).unwrap();

            //Verify Cartographer accepts isolated Vault + workspace coordinates
            let ws_cfg = WorkspaceConfig {
                id: preset_key.clone(),
                schema_id: preset_key.clone(),
                live_path: live_root.to_string_lossy().into_owned(),
                mods_path: mods_dir.to_string_lossy().into_owned(),
                docs_path: Some(docs_dir.to_string_lossy().into_owned()),
                vault_path: vault_dir.to_string_lossy().into_owned(),
                master_vault_path: Some(case_root.join("IsolatedVault").to_string_lossy().into_owned()),
                ..Default::default()
            };
            validate_workspace_coordinate_isolation(&ws_cfg)
                .unwrap_or_else(|e| panic!("Coordinate isolation failed for {}: {}", preset_key, e));

            // 2. Seed realistic vanilla game files (executables, anti-cheat markers, and shared vanilla data)
            let exe_base_dir = match schema
                .paths
                .executable_subdir
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(sub) => live_root.join(sub.replace('/', std::path::MAIN_SEPARATOR_STR)),
                None => live_root.clone(),
            };
            std::fs::create_dir_all(&exe_base_dir).unwrap();
            let exe_name = schema
                .executable_names
                .first()
                .cloned()
                .unwrap_or_else(|| "GameEngine.exe".to_string());
            let exe_target = live_root.join(exe_name.replace('/', std::path::MAIN_SEPARATOR_STR));
            if let Some(p) = exe_target.parent() {
                std::fs::create_dir_all(p).unwrap();
            }
            std::fs::write(&exe_target, format!("MZ_VANILLA_EXE_{}", preset_key)).unwrap();
            std::fs::write(
                live_root.join("vanilla_engine_core.bin"),
                format!("VANILLA_CORE_ARCHIVE_{}", preset_key),
            )
            .unwrap();

            if let Some(ref ac) = schema.anticheat_guard {
                if let Some(first_marker) = ac.detect_paths.first() {
                    let marker_path =
                        live_root.join(first_marker.replace('/', std::path::MAIN_SEPARATOR_STR));
                    if first_marker.to_ascii_lowercase().ends_with(".exe")
                        || first_marker.to_ascii_lowercase().ends_with(".dll")
                    {
                        if let Some(p) = marker_path.parent() {
                            std::fs::create_dir_all(p).unwrap();
                        }
                        std::fs::write(&marker_path, b"ANTICHEAT_GUARD_BINARY").unwrap();
                    } else {
                        std::fs::create_dir_all(&marker_path).unwrap();
                        std::fs::write(marker_path.join("ac_service.dat"), b"AC_DATA").unwrap();
                    }
                }
            }

            // Whenever mods_dir is inside live_root, seed vanilla files directly inside mods_dir
            // to guarantee Sanctuary never sweeps, deletes, or renames vanilla files!
            if crate::utils::path_is_within_root(&mods_dir, &live_root) {
                std::fs::write(
                    mods_dir.join("vanilla_base_content.dat"),
                    format!("VANILLA_MODS_SUBDIR_DATA_{}", preset_key),
                )
                .unwrap();
            }

            // 3. Seed precious user campaign saves inside docs_dir (handling "*" and nested subpaths)
            let raw_save_targets = schema
                .time_capsule
                .as_ref()
                .and_then(|tc| tc.save_airgap_targets.clone())
                .unwrap_or_default();
            let sample_save_ext = schema
                .lab_verification
                .as_ref()
                .and_then(|lv| lv.save_extensions.as_ref())
                .and_then(|exts| {
                    exts.iter()
                        .map(|e| e.trim())
                        .find(|e| e.starts_with('.') && e.len() > 1)
                })
                .unwrap_or(".sav");
            std::fs::write(
                docs_dir.join("user_graphics_prefs.cfg"),
                b"resolution=3840x2160",
            )
            .unwrap();
            for raw_t in &raw_save_targets {
                let concrete_rel = if raw_t.trim() == "*" {
                    "76561198099887766".to_string()
                } else if raw_t.contains('*') {
                    raw_t.replace('*', "76561198099887766")
                } else {
                    raw_t.trim().to_string()
                };
                if !concrete_rel.is_empty() {
                    let save_folder =
                        docs_dir.join(concrete_rel.replace('/', std::path::MAIN_SEPARATOR_STR));
                    std::fs::create_dir_all(&save_folder).unwrap();
                    std::fs::write(
                        save_folder.join(format!("campaign_slot_01{}", sample_save_ext)),
                        format!("PRECIOUS_400HR_SAVE_{}", preset_key),
                    )
                    .unwrap();
                }
            }

            // Snapshot exact cryptographic SHA-256 trees of GameRoot and UserData BEFORE Sanctuary touches anything
            let pre_live_tree = hash_file_tree(&live_root);
            let pre_docs_tree = hash_file_tree(&docs_dir);

            let vp = vault_dir.to_string_lossy().to_string();
            let lp = live_root.to_string_lossy().to_string();
            let mp = mods_dir.to_string_lossy().to_string();
            let dp = docs_dir.to_string_lossy().to_string();

            // 4. Capture Clean Vanilla Baseline before first deploy
            capture_or_verify_vanilla_baseline_sync(&lp, &vp, Some(&dp), &schema_opt, false)
                .unwrap_or_else(|e| panic!("Baseline capture failed for {}: {}", preset_key, e));

            // 5. Build synthetic mods + verify hostile .exe/.bat projection is 100% blocked
            let primary_ext = schema
                .extensions
                .supported
                .iter()
                .map(|e| e.trim())
                .find(|e| {
                    !e.is_empty()
                        && !e.eq_ignore_ascii_case(".dll")
                        && !e.eq_ignore_ascii_case(".asi")
                })
                .or_else(|| schema.extensions.supported.first().map(|s| s.as_str()))
                .unwrap_or(".mod");
            let clean_ext = if primary_ext.starts_with('.') {
                primary_ext.to_string()
            } else {
                format!(".{}", primary_ext)
            };

            let mod_a_v1 = vault_mods.join(format!("AlphaOverhaul{}", clean_ext));
            let mod_a_v2 = vault_mods.join(format!("AlphaOverhaul_v2{}", clean_ext));
            let mod_b = vault_mods.join(format!("BetaAddon{}", clean_ext));
            let hostile_exe = vault_mods.join("StealerPayload.exe");
            let hostile_bat = vault_mods.join("DropperScript.bat");
            std::fs::write(&mod_a_v1, b"ALPHA_MOD_V1_BYTES").unwrap();
            std::fs::write(&mod_a_v2, b"ALPHA_MOD_V2_BYTES").unwrap();
            std::fs::write(&mod_b, b"BETA_MOD_BYTES").unwrap();
            std::fs::write(&hostile_exe, b"MZ_HOSTILE_EXECUTABLE").unwrap();
            std::fs::write(&hostile_bat, b"@echo off\ncalc.exe").unwrap();

            let mut plan_a = DeploymentPlan::default();
            assert!(
                !plan_a.record_vfs_file(
                    hostile_exe.clone(),
                    mods_dir.join("StealerPayload.exe"),
                    false,
                    false,
                    true,
                    &mods_dir,
                ),
                "VFS must block .exe projection on preset {}",
                preset_key
            );
            assert!(
                !plan_a.record_route(
                    hostile_bat.clone(),
                    live_root.join("DropperScript.bat"),
                    true,
                    false,
                    false,
                    true,
                ),
                "Routed deployer must block .bat projection on preset {}",
                preset_key
            );

            assert!(plan_a.record_vfs_file(
                mod_a_v1.clone(),
                mods_dir.join(format!("AlphaOverhaul{}", clean_ext)),
                false,
                false,
                true,
                &mods_dir,
            ));
            assert!(plan_a.record_vfs_file(
                mod_b.clone(),
                mods_dir.join("SubPack").join(format!("BetaAddon{}", clean_ext)),
                false,
                false,
                true,
                &mods_dir,
            ));

            // Exercise install_routes if configured on this preset
            let mut routed_live_native_hook = false;
            if let Some(routes) = &schema.install_routes {
                for (r_idx, route) in routes.iter().enumerate() {
                    let r_ext = route
                        .extensions
                        .first()
                        .cloned()
                        .unwrap_or_else(|| ".dat".to_string());
                    let r_ext_dot = if r_ext.starts_with('.') {
                        r_ext
                    } else {
                        format!(".{}", r_ext)
                    };
                    let sample_leaf = route
                        .file_names
                        .as_ref()
                        .and_then(|names| names.first().cloned())
                        .unwrap_or_else(|| format!("SanctuaryRoute_{}{}", r_idx, r_ext_dot));
                    let route_src_dir = match route
                        .folder_match
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        Some(fm) => vault_mods.join(fm.replace('/', std::path::MAIN_SEPARATOR_STR)),
                        None => vault_mods.clone(),
                    };
                    std::fs::create_dir_all(&route_src_dir).unwrap();
                    let route_src = route_src_dir.join(&sample_leaf);
                    std::fs::write(&route_src, format!("ROUTED_PAYLOAD_{}_{}", preset_key, r_idx))
                        .unwrap();
                    let rel_hint = match route
                        .folder_match
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        Some(fm) => format!("{}/{}", fm.trim_matches('/'), sample_leaf),
                        None => sample_leaf.clone(),
                    };
                    if let Some((target_file, _base_root, preserve_vanilla, _)) =
                        resolve_route_for_file(
                            &route_src,
                            &rel_hint,
                            std::slice::from_ref(route),
                            &live_root,
                            &docs_dir,
                            &mods_dir,
                        )
                    {
                        if crate::utils::path_is_within_root(&target_file, &live_root)
                            && crate::utils::is_native_code_hook_extension(&target_file)
                        {
                            routed_live_native_hook = true;
                        }
                        plan_a.record_route(
                            route_src,
                            target_file,
                            preserve_vanilla,
                            false,
                            false,
                            true,
                        );
                    }
                }
            }

            let routed_wal = vault_dir.join(".sanctuary_routed_links.jsonl");
            let _ = reconcile_routed_deployment(&vp, &plan_a, Some(&routed_wal));
            let deployed_a = reconcile_vfs_deployment_with_live_root(
                &mods_dir,
                &vp,
                &vault_mods,
                &schema_opt,
                schema
                    .constraints
                    .as_ref()
                    .and_then(|c| c.mods_dir_is_shared_with_vanilla)
                    .unwrap_or(false),
                Some(&live_root),
                &plan_a,
            );
            crate::utils::set_vault_kv(
                &vp,
                "deployed_links",
                &serde_json::to_string(&deployed_a).unwrap(),
            );
            let _ = std::fs::remove_file(mods_dir.join(".sanctuary_deploy_journal.jsonl"));
            let _ = std::fs::remove_file(&routed_wal);

            assert!(!mods_dir.join("StealerPayload.exe").exists());
            assert!(!live_root.join("DropperScript.bat").exists());

            // Verify Anti-Cheat Dirty-Root Interlock engages whenever anti-cheat + native root hooks coexist
            if schema.anticheat_guard.is_some() && routed_live_native_hook {
                let ac = inspect_anticheat_preflight_sync(&lp, &mp, &vp, &schema_opt);
                assert!(
                    ac.anticheat_detected && ac.requires_offline_guard_or_disarm,
                    "Anti-cheat dirty-root interlock must engage on {}",
                    preset_key
                );
            }

            // 6. Hot-swap to Blueprint B (upgrade AlphaOverhaul -> v2, remove BetaAddon)
            let mut plan_b = DeploymentPlan::default();
            assert!(plan_b.record_vfs_file(
                mod_a_v2.clone(),
                mods_dir.join(format!("AlphaOverhaul{}", clean_ext)),
                false,
                false,
                true,
                &mods_dir,
            ));
            let deployed_b = reconcile_vfs_deployment_with_live_root(
                &mods_dir,
                &vp,
                &vault_mods,
                &schema_opt,
                schema
                    .constraints
                    .as_ref()
                    .and_then(|c| c.mods_dir_is_shared_with_vanilla)
                    .unwrap_or(false),
                Some(&live_root),
                &plan_b,
            );
            crate::utils::set_vault_kv(
                &vp,
                "deployed_links",
                &serde_json::to_string(&deployed_b).unwrap(),
            );
            assert!(!mods_dir
                .join("SubPack")
                .join(format!("BetaAddon{}", clean_ext))
                .exists());
            assert_eq!(
                std::fs::read(mods_dir.join(format!("AlphaOverhaul{}", clean_ext))).unwrap(),
                b"ALPHA_MOD_V2_BYTES"
            );

            // 7. Groundhog Save Airgap + Simulated Crash Recovery across every preset with save targets
            if !raw_save_targets.is_empty() {
                apply_save_airgap_with_vault(&dp, Some(&vp), true, &schema_opt).unwrap_or_else(
                    |e| panic!("Save airgap enable failed on {}: {}", preset_key, e),
                );
                let storage = resolve_airgap_storage_paths(&docs_dir, Some(&vp));
                let marker_file = storage.primary_airgap_root.join(".airgap_active.json");
                std::fs::write(
                    &marker_file,
                    r#"{"active":true,"instance_id":"crashed-session-blast-chamber"}"#,
                )
                .unwrap();
                let rec = recover_stranded_airgap_if_needed(&docs_dir, &vp, &schema_opt)
                    .unwrap_or_else(|e| {
                        panic!("Stranded airgap crash recovery failed on {}: {}", preset_key, e)
                    });
                assert!(
                    rec.recovered,
                    "Stranded save airgap must self-recover on {}",
                    preset_key
                );
                set_tree_readonly(&storage.primary_airgap_root, false);
                set_tree_readonly(&storage.secondary_vault_mirror, false);
                let _ = std::fs::remove_dir_all(&storage.primary_airgap_root);
                let _ = std::fs::remove_dir_all(&storage.sandbox_root);
                let _ = std::fs::remove_dir_all(&storage.secondary_vault_mirror);
            }

            // 8. 1-Click Disarm to Pure Vanilla -> assert 100.000% byte-for-byte restoration of GameRoot & UserData!
            let disarm = disarm_to_pure_vanilla_sync(&lp, &mp, &vp, Some(&dp), &schema_opt)
                .unwrap_or_else(|e| panic!("Pure vanilla disarm failed on {}: {}", preset_key, e));
            assert!(
                disarm.online_safe,
                "Disarmed workspace must be online_safe on {} (dirty: {:?})",
                preset_key, disarm.remaining_dirty_root_hooks
            );

            let post_live_tree = hash_file_tree(&live_root);
            let post_docs_tree = hash_file_tree(&docs_dir);
            assert_eq!(
                post_live_tree, pre_live_tree,
                "VANILLA GAME ROOT DRIFT DETECTED AFTER DISARM ON PRESET '{}'",
                preset_key
            );
            assert_eq!(
                post_docs_tree, pre_docs_tree,
                "USER SAVES / DOCS DRIFT DETECTED AFTER AIRGAP & DISARM ON PRESET '{}'",
                preset_key
            );
        }

        let _ = crate::utils::remove_dir_all_clearing_readonly(&root_sandbox);
    }
}




