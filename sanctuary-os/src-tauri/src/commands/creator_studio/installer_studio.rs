use crate::utils::atomic_write_bytes;
use serde::{Deserialize, Serialize};
use std::fs;

const SANCTUARY_INSTALLER_PROJECT_FILE: &str = ".sanctuary.installer.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModularInstallerFileMapping {
    pub source_rel: String,
    pub destination_rel: String,
    pub is_folder: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModularInstallerOption {
    pub id: String,
    pub name: String,
    pub description: String,
    pub image_rel: Option<String>,
    pub selection_state: String, // "Required" | "Recommended" | "Optional"
    pub condition_flag_set: Option<String>,
    pub files: Vec<ModularInstallerFileMapping>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModularInstallerGroup {
    pub id: String,
    pub title: String,
    pub group_type: String, // "SelectExactlyOne" | "SelectAtMostOne" | "SelectAny" | "SelectAll"
    pub options: Vec<ModularInstallerOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModularInstallerStep {
    pub id: String,
    pub title: String,
    pub required_flag: Option<String>,
    pub groups: Vec<ModularInstallerGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModularInstallerProject {
    pub schema_version: u32,
    pub package_name: String,
    pub author: String,
    pub version: String,
    pub summary: String,
    pub emit_fomod_xml: bool,
    pub steps: Vec<ModularInstallerStep>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModularInstallerCompileResult {
    pub project_json_path: String,
    pub fomod_info_xml_path: Option<String>,
    pub fomod_module_config_xml_path: Option<String>,
    pub step_count: usize,
    pub option_count: usize,
}

fn xml_escape(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

pub(crate) fn build_fomod_xml_documents(proj: &ModularInstallerProject) -> (String, String) {
    let info_xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<fomod>\n  <Name>{}</Name>\n  <Author>{}</Author>\n  <Version>{}</Version>\n  <Description>{}</Description>\n</fomod>\n",
        xml_escape(&proj.package_name),
        xml_escape(&proj.author),
        xml_escape(&proj.version),
        xml_escape(&proj.summary),
    );

    let mut cfg = String::with_capacity(4096);
    cfg.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    cfg.push_str("<config xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xsi:noNamespaceSchemaLocation=\"http://qconsulting.ca/fo3/ModConfig5.0.xsd\">\n");
    cfg.push_str(&format!(
        "  <moduleName>{}</moduleName>\n",
        xml_escape(&proj.package_name)
    ));
    cfg.push_str("  <installSteps order=\"Explicit\">\n");

    for step in &proj.steps {
        cfg.push_str(&format!(
            "    <installStep name=\"{}\">\n",
            xml_escape(&step.title)
        ));
        if let Some(ref req_flag) = step.required_flag.as_ref().filter(|s| !s.trim().is_empty()) {
            cfg.push_str("      <visible>\n        <flagDependency flag=\"");
            cfg.push_str(&xml_escape(req_flag.trim()));
            cfg.push_str("\" value=\"On\"/>\n      </visible>\n");
        }
        cfg.push_str("      <optionalFileGroups order=\"Explicit\">\n");
        for grp in &step.groups {
            let gtype = match grp.group_type.as_str() {
                "SelectExactlyOne" | "SelectAtMostOne" | "SelectAll" | "SelectAny" => {
                    grp.group_type.as_str()
                }
                _ => "SelectAny",
            };
            cfg.push_str(&format!(
                "        <group name=\"{}\" type=\"{}\">\n          <plugins order=\"Explicit\">\n",
                xml_escape(&grp.title),
                gtype
            ));
            for opt in &grp.options {
                cfg.push_str(&format!(
                    "            <plugin name=\"{}\">\n              <description>{}</description>\n",
                    xml_escape(&opt.name),
                    xml_escape(&opt.description)
                ));
                if let Some(ref img) = opt.image_rel.as_ref().filter(|s| !s.trim().is_empty()) {
                    cfg.push_str(&format!(
                        "              <image path=\"{}\"/>\n",
                        xml_escape(&img.replace('/', "\\"))
                    ));
                }
                if let Some(ref flag_name) =
                    opt.condition_flag_set.as_ref().filter(|s| !s.trim().is_empty())
                {
                    cfg.push_str("              <conditionFlags>\n                <flag name=\"");
                    cfg.push_str(&xml_escape(flag_name.trim()));
                    cfg.push_str("\">On</flag>\n              </conditionFlags>\n");
                }
                if !opt.files.is_empty() {
                    cfg.push_str("              <files>\n");
                    for fm in &opt.files {
                        let tag = if fm.is_folder { "folder" } else { "file" };
                        let src = fm.source_rel.trim().trim_matches('/').replace('/', "\\");
                        let dst = fm.destination_rel.trim().trim_matches('/').replace('/', "\\");
                        cfg.push_str(&format!(
                            "                <{} source=\"{}\" destination=\"{}\" priority=\"0\"/>\n",
                            tag,
                            xml_escape(&src),
                            xml_escape(&dst)
                        ));
                    }
                    cfg.push_str("              </files>\n");
                }
                let tdesc = match opt.selection_state.as_str() {
                    "Required" => "Required",
                    "Recommended" => "Recommended",
                    _ => "Optional",
                };
                cfg.push_str(&format!(
                    "              <typeDescriptor>\n                <type name=\"{}\"/>\n              </typeDescriptor>\n            </plugin>\n",
                    tdesc
                ));
            }
            cfg.push_str("          </plugins>\n        </group>\n");
        }
        cfg.push_str("      </optionalFileGroups>\n    </installStep>\n");
    }

    cfg.push_str("  </installSteps>\n</config>\n");
    (info_xml, cfg)
}

#[tauri::command]
pub async fn load_sandbox_modular_installer(
    vault_path: String,
    sandbox_mod_name: String,
) -> Result<ModularInstallerProject, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (target, _) = crate::commands::edge_network::resolve_sandbox_or_vault_mod_dir(
            &vault_path,
            &sandbox_mod_name,
        )?;
        let dir = if target.is_dir() {
            target
        } else {
            target
                .parent()
                .ok_or_else(|| "Invalid Sandbox folder.".to_string())?
                .to_path_buf()
        };
        let proj_file = dir.join(SANCTUARY_INSTALLER_PROJECT_FILE);
        if proj_file.is_file() {
            if let Ok(raw) = fs::read_to_string(&proj_file) {
                if let Ok(parsed) = serde_json::from_str::<ModularInstallerProject>(&raw) {
                    return Ok(parsed);
                }
            }
        }
        let default_title = dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Modular_Package")
            .to_string();

        Ok(ModularInstallerProject {
            schema_version: 1,
            package_name: default_title.clone(),
            author: "Creator".to_string(),
            version: "1.0.0".to_string(),
            summary: "Multi-option modular installer authored in Sanctuary OS.".to_string(),
            emit_fomod_xml: true,
            steps: vec![ModularInstallerStep {
                id: "step_main".to_string(),
                title: "1. Core & Variant Options".to_string(),
                required_flag: None,
                groups: vec![ModularInstallerGroup {
                    id: "grp_edition".to_string(),
                    title: "Choose Edition / Preset".to_string(),
                    group_type: "SelectExactlyOne".to_string(),
                    options: vec![
                        ModularInstallerOption {
                            id: "opt_standard".to_string(),
                            name: "Standard Balanced Preset".to_string(),
                            description: "Recommended balanced configuration for most setups.".to_string(),
                            image_rel: None,
                            selection_state: "Recommended".to_string(),
                            condition_flag_set: None,
                            files: vec![ModularInstallerFileMapping {
                                source_rel: "Core".to_string(),
                                destination_rel: "".to_string(),
                                is_folder: true,
                            }],
                        },
                        ModularInstallerOption {
                            id: "opt_alt".to_string(),
                            name: "High-Intensity Variant".to_string(),
                            description: "Optional alternative flavor.".to_string(),
                            image_rel: None,
                            selection_state: "Optional".to_string(),
                            condition_flag_set: None,
                            files: vec![ModularInstallerFileMapping {
                                source_rel: "Variant_Alt".to_string(),
                                destination_rel: "".to_string(),
                                is_folder: true,
                            }],
                        },
                    ],
                }],
            }],
        })
    })
    .await
    .map_err(|e| format!("Load modular installer join error: {}", e))?
}

#[tauri::command]
pub async fn compile_sandbox_modular_installer(
    vault_path: String,
    sandbox_mod_name: String,
    project: ModularInstallerProject,
) -> Result<ModularInstallerCompileResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (target, is_from_mods) = crate::commands::edge_network::resolve_sandbox_or_vault_mod_dir(
            &vault_path,
            &sandbox_mod_name,
        )?;
        if is_from_mods {
            return Err("Modular installer compilation is restricted to Dev/Sandbox.".to_string());
        }
        let dir = if target.is_dir() {
            target
        } else {
            target
                .parent()
                .ok_or_else(|| "Invalid Sandbox project directory.".to_string())?
                .to_path_buf()
        };

        let proj_path = dir.join(SANCTUARY_INSTALLER_PROJECT_FILE);
        let pretty = serde_json::to_string_pretty(&project).map_err(|e| e.to_string())?;
        atomic_write_bytes(&proj_path, pretty.as_bytes())?;

        let mut info_out = None;
        let mut cfg_out = None;
        if project.emit_fomod_xml {
            let fomod_dir = dir.join("fomod");
            fs::create_dir_all(&fomod_dir).map_err(|e| e.to_string())?;
            let (info_xml, cfg_xml) = build_fomod_xml_documents(&project);
            let info_p = fomod_dir.join("info.xml");
            let cfg_p = fomod_dir.join("ModuleConfig.xml");
            atomic_write_bytes(&info_p, info_xml.as_bytes())?;
            atomic_write_bytes(&cfg_p, cfg_xml.as_bytes())?;
            info_out = Some(info_p.to_string_lossy().to_string());
            cfg_out = Some(cfg_p.to_string_lossy().to_string());
        }

        let option_count = project
            .steps
            .iter()
            .flat_map(|s| s.groups.iter())
            .map(|g| g.options.len())
            .sum();

        Ok(ModularInstallerCompileResult {
            project_json_path: proj_path.to_string_lossy().to_string(),
            fomod_info_xml_path: info_out,
            fomod_module_config_xml_path: cfg_out,
            step_count: project.steps.len(),
            option_count,
        })
    })
    .await
    .map_err(|e| format!("Compile modular installer join error: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_valid_well_formed_fomod_xml_from_visual_installer_project() {
        let proj = ModularInstallerProject {
            schema_version: 1,
            package_name: "Aether Lighting & Swatches".to_string(),
            author: "MasonOne".to_string(),
            version: "2.0.0".to_string(),
            summary: "Modular multi-choice package".to_string(),
            emit_fomod_xml: true,
            steps: vec![ModularInstallerStep {
                id: "s1".to_string(),
                title: "Step 1: Core & Add-Ons".to_string(),
                required_flag: None,
                groups: vec![ModularInstallerGroup {
                    id: "g1".to_string(),
                    title: "Texture Quality".to_string(),
                    group_type: "SelectExactlyOne".to_string(),
                    options: vec![ModularInstallerOption {
                        id: "o1".to_string(),
                        name: "2K Balanced & Fast".to_string(),
                        description: "Crisp 2K textures".to_string(),
                        image_rel: Some("fomod/preview_2k.webp".to_string()),
                        selection_state: "Recommended".to_string(),
                        condition_flag_set: Some("tex_2k".to_string()),
                        files: vec![ModularInstallerFileMapping {
                            source_rel: "Options/2K".to_string(),
                            destination_rel: "".to_string(),
                            is_folder: true,
                        }],
                    }],
                }],
            }],
        };

        let (info_xml, cfg_xml) = build_fomod_xml_documents(&proj);
        roxmltree::Document::parse(&info_xml).expect("valid info.xml");
        let parsed_cfg = roxmltree::Document::parse(&cfg_xml).expect("valid ModuleConfig.xml");
        assert_eq!(parsed_cfg.root_element().tag_name().name(), "config");
        assert!(cfg_xml.contains("Aether Lighting &amp; Swatches"));
        assert!(cfg_xml.contains("SelectExactlyOne"));
    }
}
