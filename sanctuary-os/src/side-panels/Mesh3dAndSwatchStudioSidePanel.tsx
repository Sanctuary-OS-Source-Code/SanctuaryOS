import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { isDesktop } from "../utils/envUtils";
import {
  ActionButton,
  CustomDropdown,
  DashboardStatTile,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../shared";
import { SidePanelPillToggle } from "../components/universal/UniversalLayout";
import { Slider } from "../components/universal/Slider";
import { SanctuaryColorPicker } from "../components/universal/SanctuaryColorPicker";
import {
  compile3dMeshTarget,
  decodeBase64ToFloat32Array,
  decodeBase64ToUint32Array,
  exportMeshToBlenderGlb,
  inspectCreator3dMesh,
  loadSandboxSwatchStudioState,
  saveSandboxSwatchAndThumbnail,
  type CreatorSwatchVariant,
  type Mesh3dInspectionReport,
} from "../utils/creatorStudioClient";

type Studio3dTab = "viewport" | "swatches" | "compiler";
type ShaderMode = 0 | 1 | 2 | 3; // 0=PBR Lit, 1=Normals, 2=UV Checker, 3=Bone Heatmap

const VERTEX_SHADER_300ES = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_norm;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in float a_heat;

uniform mat4 u_mvp;
uniform mat4 u_model;

out vec3 v_norm;
out vec3 v_worldPos;
out vec2 v_uv;
out float v_heat;

void main() {
  vec4 wp = u_model * vec4(a_pos, 1.0);
  v_worldPos = wp.xyz;
  v_norm = normalize(mat3(u_model) * a_norm);
  v_uv = a_uv;
  v_heat = a_heat;
  gl_Position = u_mvp * vec4(a_pos, 1.0);
}
`;

const FRAGMENT_SHADER_300ES = `#version 300 es
precision highp float;

in vec3 v_norm;
in vec3 v_worldPos;
in vec2 v_uv;
in float v_heat;

uniform vec3 u_camPos;
uniform vec3 u_primaryColor;
uniform vec3 u_secondaryColor;
uniform float u_roughness;
uniform float u_metallic;
uniform int u_shaderMode;
uniform int u_hasTexture;
uniform sampler2D u_albedoTex;

out vec4 outColor;

vec3 heatRamp(float t) {
  vec3 c0 = vec3(0.18, 0.48, 0.96);
  vec3 c1 = vec3(0.12, 0.84, 0.56);
  vec3 c2 = vec3(0.96, 0.72, 0.14);
  vec3 c3 = vec3(0.95, 0.22, 0.30);
  if (t < 0.33) return mix(c0, c1, t / 0.33);
  if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
  return mix(c2, c3, clamp((t - 0.66) / 0.34, 0.0, 1.0));
}

void main() {
  vec3 N = normalize(v_norm);
  if (u_shaderMode == 1) {
    outColor = vec4(N * 0.5 + 0.5, 1.0);
    return;
  }
  if (u_shaderMode == 2) {
    vec2 grid = floor(v_uv * 16.0);
    float chk = mod(grid.x + grid.y, 2.0);
    vec3 uvCol = mix(vec3(0.14, 0.17, 0.23), vec3(0.36, 0.85, 0.90), chk);
    outColor = vec4(uvCol, 1.0);
    return;
  }
  if (u_shaderMode == 3) {
    float ndl = max(dot(N, normalize(vec3(0.5, 0.8, 0.6))), 0.28);
    outColor = vec4(heatRamp(clamp(v_heat, 0.0, 1.0)) * ndl, 1.0);
    return;
  }

  vec3 baseAlbedo = mix(u_secondaryColor, u_primaryColor, clamp(v_uv.y * 0.85 + 0.15, 0.0, 1.0));
  if (u_hasTexture == 1) {
    vec4 texSample = texture(u_albedoTex, v_uv);
    baseAlbedo = texSample.rgb * u_primaryColor;
  }

  vec3 V = normalize(u_camPos - v_worldPos);
  vec3 L1 = normalize(vec3(0.62, 0.85, 0.58));
  vec3 L2 = normalize(vec3(-0.70, 0.30, -0.55));
  vec3 H = normalize(L1 + V);

  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0) * 0.35;
  float shininess = mix(96.0, 8.0, clamp(u_roughness, 0.05, 1.0));
  float spec = pow(max(dot(N, H), 0.0), shininess) * mix(0.22, 1.15, u_metallic);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.28;

  vec3 lit = baseAlbedo * (0.24 + diff1 * 0.82 + diff2) + vec3(spec) + u_primaryColor * rim;
  // Subtle filmic tone mapping
  lit = lit / (lit + vec3(0.88)) * 1.38;
  outColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
}
`;

function hexToRgbNormalized(hex: string): [number, number, number] {
  const clean = (hex || "#5CE1E6").replace("#", "").trim();
  if (clean.length !== 6) return [0.36, 0.88, 0.9];
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return [0.36, 0.88, 0.9];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function mat4Perspective(fovRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1.0 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4LookAt(eye: [number, number, number], target: [number, number, number]): Float32Array {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let zlen = Math.hypot(zx, zy, zz) || 1;
  zx /= zlen;
  zy /= zlen;
  zz /= zlen;

  // up = [0, 1, 0]
  let xx = 1 * zz - 0 * zy;
  let xy = 0 * zx - 0 * zz;
  let xz = 0 * zy - 1 * zx;
  let xlen = Math.hypot(xx, xy, xz) || 1;
  xx /= xlen;
  xy /= xlen;
  xz /= xlen;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function mat4Multiply(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

const DEFAULT_MESH_ADAPTER_JSON = `{
  "id": "custom_engine_mesh",
  "label": "Custom Binary Rigged Geometry",
  "extensions": [".geom", ".mesh"],
  "magic_bytes": "GEOM",
  "endian": "le",
  "up_axis": "Y_UP",
  "header_size": 16,
  "vertex_count_offset": 4,
  "index_count_offset": 8,
  "vertex_stride": 32,
  "index_type": "u16",
  "attributes": [
    { "semantic": "POSITION", "component_type": "f32", "offset": 0 },
    { "semantic": "NORMAL", "component_type": "snorm16", "offset": 12 },
    { "semantic": "TEXCOORD_0", "component_type": "f16", "offset": 20 },
    { "semantic": "JOINTS_0", "component_type": "u8", "offset": 24 },
    { "semantic": "WEIGHTS_0", "component_type": "u8_norm", "offset": 28 }
  ]
}`;

export function Mesh3dAndSwatchStudioSidePanel({
  isOpen,
  onClose,
  vaultPath,
  sandboxModName,
  initialMeshFilePath,
  onOutputSaved,
}: {
  isOpen: boolean;
  onClose: () => void;
  vaultPath?: string;
  sandboxModName?: string;
  initialMeshFilePath?: string;
  onOutputSaved?: (pathOrThumb: string) => void;
}) {
  const { t } = useLexicon();
  const [tab, setTab] = useState<Studio3dTab>("viewport");
  const [meshFilePath, setMeshFilePath] = useState<string>(initialMeshFilePath || "");
  const [meshReport, setMeshReport] = useState<Mesh3dInspectionReport | null>(null);
  const [lodRatio, setLodRatio] = useState<number>(1.0);
  const [shaderMode, setShaderMode] = useState<ShaderMode>(0);
  const [wireframeOverlay, setWireframeOverlay] = useState<boolean>(false);

  // Orbit camera state
  const [yaw, setYaw] = useState<number>(0.62);
  const [pitch, setPitch] = useState<number>(0.34);
  const [distance, setDistance] = useState<number>(2.85);
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  // Swatch Studio state
  const [swatches, setSwatches] = useState<CreatorSwatchVariant[]>([]);
  const [activeSwatchIdx, setActiveSwatchIdx] = useState<number>(0);
  const [customTextureImg, setCustomTextureImg] = useState<HTMLImageElement | null>(null);
  const [isSavingSwatches, setIsSavingSwatches] = useState<boolean>(false);
  const texFileInputRef = useRef<HTMLInputElement | null>(null);

  // Blender .glb & Target Compiler state
  const [compileTargetFormat, setCompileTargetFormat] = useState<string>("GLB");
  const [compileOutPath, setCompileOutPath] = useState<string>("");
  const [generateLodChain, setGenerateLodChain] = useState<boolean>(true);
  const [recalcNormals, setRecalcNormals] = useState<boolean>(false);
  const [flipUvV, setFlipUvV] = useState<boolean>(false);
  const [useCustomAdapter, setUseCustomAdapter] = useState<boolean>(false);
  const [customAdapterJson, setCustomAdapterJson] = useState<string>(DEFAULT_MESH_ADAPTER_JSON);
  const [isCompilingMesh, setIsCompilingMesh] = useState<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const glResourcesRef = useRef<{
    gl: WebGL2RenderingContext;
    prog: WebGLProgram;
    vao: WebGLVertexArrayObject;
    vbo: WebGLBuffer;
    ibo: WebGLBuffer;
    tex: WebGLTexture;
    indexCount: number;
    center: [number, number, number];
    scale: number;
  } | null>(null);

  useEffect(() => {
    if (initialMeshFilePath) {
      setMeshFilePath(initialMeshFilePath);
    }
  }, [initialMeshFilePath]);

  const parsedAdapterOverride = useMemo(() => {
    if (!useCustomAdapter) return null;
    try {
      return JSON.parse(customAdapterJson);
    } catch {
      return null;
    }
  }, [useCustomAdapter, customAdapterJson]);

  const loadMesh = useCallback(async () => {
    if (!isOpen) return;
    try {
      const rep = await inspectCreator3dMesh({
        vaultPath,
        filePath: meshFilePath || null,
        adapterOverride: parsedAdapterOverride,
        previewLodRatio: lodRatio,
      });
      setMeshReport(rep);
      if (!compileOutPath && vaultPath) {
        const cleanVault = vaultPath.replace(/[\\/]+$/, "").replace(/[\\/]mods$/i, "");
        const sep = cleanVault.includes("\\") ? "\\" : "/";
        const folder = (sandboxModName || "Custom3DMod").replace(/\\/g, "/").split("/")[0];
        setCompileOutPath(`${cleanVault}${sep}Dev${sep}Sandbox${sep}${folder}${sep}compiled_mesh.glb`);
      }
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    }
  }, [isOpen, vaultPath, meshFilePath, parsedAdapterOverride, lodRatio, compileOutPath, sandboxModName]);

  useEffect(() => {
    void loadMesh();
  }, [loadMesh]);

  useEffect(() => {
    if (!isOpen) return;
    loadSandboxSwatchStudioState(vaultPath, sandboxModName).then((st) => {
      if (Array.isArray(st.swatches) && st.swatches.length > 0) {
        setSwatches(st.swatches);
        setActiveSwatchIdx(0);
      }
    });
  }, [isOpen, vaultPath, sandboxModName]);

  const activeSwatch = swatches[activeSwatchIdx] || {
    id: "default",
    label: "Default",
    primary_hex: "#5CE1E6",
    secondary_hex: "#1E293B",
    roughness: 0.45,
    metallic: 0.15,
  };

  // Initialize & upload WebGL2 geometry whenever `meshReport` changes
  useEffect(() => {
    if (!isOpen || !meshReport || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const gl = canvas.getContext("webgl2", {
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) return;

    const compileShader = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };
    const vs = compileShader(gl.VERTEX_SHADER, VERTEX_SHADER_300ES);
    const fs = compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_300ES);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    const vData = decodeBase64ToFloat32Array(meshReport.interleaved_vertices_f32_b64);
    const iData = decodeBase64ToUint32Array(meshReport.indices_u32_b64);

    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);

    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, vData, gl.STATIC_DRAW);

    const stride = 9 * 4; // 36 bytes
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 32);

    const ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, iData, gl.STATIC_DRAW);

    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([255, 255, 255, 255])
    );

    const cx = (meshReport.bounds_min[0] + meshReport.bounds_max[0]) * 0.5;
    const cy = (meshReport.bounds_min[1] + meshReport.bounds_max[1]) * 0.5;
    const cz = (meshReport.bounds_min[2] + meshReport.bounds_max[2]) * 0.5;
    const maxDim = Math.max(
      meshReport.dimensions[0],
      meshReport.dimensions[1],
      meshReport.dimensions[2],
      0.001
    );
    const scale = 1.65 / maxDim;

    glResourcesRef.current = {
      gl,
      prog,
      vao,
      vbo,
      ibo,
      tex,
      indexCount: iData.length,
      center: [cx, cy, cz],
      scale,
    };

    return () => {
      gl.deleteBuffer(vbo);
      gl.deleteBuffer(ibo);
      gl.deleteTexture(tex);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
      glResourcesRef.current = null;
    };
  }, [isOpen, meshReport]);

  // Upload custom texture image when chosen
  useEffect(() => {
    const res = glResourcesRef.current;
    if (!res || !customTextureImg) return;
    const { gl, tex } = res;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, customTextureImg);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }, [customTextureImg, meshReport]);

  // Render WebGL2 frame whenever camera, swatch, or shader mode changes
  const renderViewportFrame = useCallback(() => {
    const res = glResourcesRef.current;
    const canvas = canvasRef.current;
    if (!res || !canvas) return;
    const { gl, prog, vao, tex, indexCount, center, scale } = res;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const dispW = Math.max(320, Math.floor(canvas.clientWidth * dpr));
    const dispH = Math.max(240, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== dispW || canvas.height !== dispH) {
      canvas.width = dispW;
      canvas.height = dispH;
    }

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const ex = distance * Math.cos(pitch) * Math.sin(yaw);
    const ey = distance * Math.sin(pitch);
    const ez = distance * Math.cos(pitch) * Math.cos(yaw);

    const proj = mat4Perspective(0.72, canvas.width / canvas.height, 0.05, 50.0);
    const view = mat4LookAt([ex, ey, ez], [0, 0, 0]);
    const model = new Float32Array([
      scale, 0, 0, 0,
      0, scale, 0, 0,
      0, 0, scale, 0,
      -center[0] * scale, -center[1] * scale, -center[2] * scale, 1,
    ]);
    const vp = mat4Multiply(proj, view);
    const mvp = mat4Multiply(vp, model);

    gl.useProgram(prog);
    gl.bindVertexArray(vao);

    gl.uniformMatrix4fv(gl.getUniformLocation(prog, "u_mvp"), false, mvp);
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, "u_model"), false, model);
    gl.uniform3f(gl.getUniformLocation(prog, "u_camPos"), ex, ey, ez);

    const pCol = hexToRgbNormalized(activeSwatch.primary_hex);
    const sCol = hexToRgbNormalized(activeSwatch.secondary_hex || "#1E293B");
    gl.uniform3f(gl.getUniformLocation(prog, "u_primaryColor"), pCol[0], pCol[1], pCol[2]);
    gl.uniform3f(gl.getUniformLocation(prog, "u_secondaryColor"), sCol[0], sCol[1], sCol[2]);
    gl.uniform1f(gl.getUniformLocation(prog, "u_roughness"), activeSwatch.roughness ?? 0.45);
    gl.uniform1f(gl.getUniformLocation(prog, "u_metallic"), activeSwatch.metallic ?? 0.15);
    gl.uniform1i(gl.getUniformLocation(prog, "u_shaderMode"), shaderMode);
    gl.uniform1i(gl.getUniformLocation(prog, "u_hasTexture"), customTextureImg ? 1 : 0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(gl.getUniformLocation(prog, "u_albedoTex"), 0);

    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_INT, 0);

    if (wireframeOverlay) {
      gl.uniform3f(gl.getUniformLocation(prog, "u_primaryColor"), 0.95, 0.98, 1.0);
      gl.uniform1i(gl.getUniformLocation(prog, "u_shaderMode"), 0);
      for (let tri = 0; tri + 2 < indexCount; tri += 3) {
        gl.drawElements(gl.LINE_LOOP, 3, gl.UNSIGNED_INT, tri * 4);
      }
    }
  }, [yaw, pitch, distance, activeSwatch, shaderMode, customTextureImg, wireframeOverlay]);

  useEffect(() => {
    renderViewportFrame();
  }, [renderViewportFrame, meshReport, tab]);

  const handleBrowseMesh = async () => {
    if (!isDesktop()) return;
    const picked = await open({
      multiple: false,
      filters: [{ name: "3D Geometry (.glb, .obj, Binary)", extensions: ["glb", "obj", "geom", "mesh", "bin"] }],
    });
    if (typeof picked === "string" && picked.trim()) {
      setMeshFilePath(picked.trim());
    }
  };

  const handleExportForBlender = async () => {
    if (!isDesktop() || !vaultPath) return;
    const cleanVault = vaultPath.replace(/[\\/]+$/, "").replace(/[\\/]mods$/i, "");
    const sep = cleanVault.includes("\\") ? "\\" : "/";
    const folder = (sandboxModName || "Custom3DMod").replace(/\\/g, "/").split("/")[0];
    const outGlb = `${cleanVault}${sep}Dev${sep}Sandbox${sep}${folder}${sep}blender_edit.glb`;
    setIsCompilingMesh(true);
    try {
      const res = await exportMeshToBlenderGlb({
        vaultPath,
        sourceFilePath: meshFilePath || null,
        outputGlbPath: outGlb,
        adapterOverride: parsedAdapterOverride,
      });
      useStore
        .getState()
        .pushStatus(
          `${t("mesh3d_blender_exported_toast", "Exported Khronos glTF 2.0 .glb for Blender:")} ${res.output_file_path}`,
          "success"
        );
      onOutputSaved?.(res.output_file_path);
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsCompilingMesh(false);
    }
  };

  const handleCompileTargetGeometry = async () => {
    if (!isDesktop() || !vaultPath || !compileOutPath.trim()) return;
    setIsCompilingMesh(true);
    try {
      const res = await compile3dMeshTarget(vaultPath, {
        source_file_path: meshFilePath || "procedural://sanctuary_showcase_pedestal",
        output_file_path: compileOutPath.trim(),
        target_format: compileTargetFormat,
        adapter_override: parsedAdapterOverride,
        generate_lod_chain: generateLodChain,
        recalculate_smooth_normals: recalcNormals,
        flip_uv_v: flipUvV,
      });
      useStore
        .getState()
        .pushStatus(
          t(
            "mesh3d_compiled_toast",
            "Compiled 3D geometry & auto-decimated LOD chain!"
          ),
          "success"
        );
      onOutputSaved?.(res.output_file_path);
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsCompilingMesh(false);
    }
  };

  const handleCaptureWebpThumbnailAndSaveSwatches = async (captureThumb: boolean) => {
    if (!isDesktop() || !vaultPath || !sandboxModName) {
      useStore
        .getState()
        .pushStatus(
          t("mesh3d_desktop_save_req", "Select a Sandbox {Mod} in Desktop Sanctuary OS to save swatches & WebP thumbnails."),
          "warning"
        );
      return;
    }
    setIsSavingSwatches(true);
    try {
      renderViewportFrame();
      let webpB64: string | null = null;
      if (captureThumb && canvasRef.current) {
        webpB64 = canvasRef.current.toDataURL("image/webp", 0.88);
      }
      const saved = await saveSandboxSwatchAndThumbnail({
        vaultPath,
        sandboxModName,
        swatches,
        webpThumbnailBase64: webpB64,
      });
      useStore
        .getState()
        .pushStatus(
          captureThumb
            ? t("mesh3d_thumb_captured_toast", "Captured EXIF-free WebP catalog thumbnail & saved swatches!")
            : t("mesh3d_swatches_saved_toast", "Saved swatch variants to Sandbox project!"),
          "success"
        );
      if (saved.thumbnail_rel) {
        onOutputSaved?.(saved.thumbnail_rel);
      }
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsSavingSwatches(false);
    }
  };

  const updateActiveSwatch = (patch: Partial<CreatorSwatchVariant>) => {
    setSwatches((prev) =>
      prev.map((sw, idx) => (idx === activeSwatchIdx ? { ...sw, ...patch } : sw))
    );
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("mesh3d_studio_title", "3D Mesh Viewport, Swatch Studio & Blender .glb Compiler")}
      subtitle={
        meshReport
          ? `${meshReport.file_name} • ${meshReport.vertex_count} Verts • ${meshReport.triangle_count} Tris`
          : t("mesh3d_studio_sub", "WebGL2 3D orbit preview, multi-swatch composer, WebP thumbnailer, and glTF 2.0 round-trip")
      }
      icon={t("icon_view_in_ar", "view_in_ar")}
      widthClass="w-[95vw] max-w-[1180px]"
      backdropZ="z-[60000]"
      panelZ="z-[60001]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_folder_open", "folder_open")}
            onClick={() => void handleBrowseMesh()}
            tooltip={t("edge_autopush_btn_browse", "Browse")}
          />
          <PanelHeaderButton
            icon={t("icon_photo_camera", "photo_camera")}
            variant="accent"
            disabled={isSavingSwatches}
            onClick={() => void handleCaptureWebpThumbnailAndSaveSwatches(true)}
            tooltip={t("mesh3d_capture_webp_btn", "Capture EXIF-Free WebP Catalog Thumbnail")}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-5 pb-6">
        <SidePanelHeroCard
          icon={t("icon_deployed_code", "deployed_code")}
          title={t("mesh3d_hero_title", "In-OS WebGL2 3D Viewport & Native Blender glTF 2.0 (.glb) Bridge")}
          subtitle={t(
            "mesh3d_hero_sub",
            "Zero version-locked Blender Python add-ons — export standard .glb, sculpt in any Blender release, and compile back with auto-LODs"
          )}
          description={t(
            "mesh3d_hero_desc",
            "Orbit your 3D geometry live, inspect UVs, normals, and bone-weight heatmaps, compose multi-color swatches, snap a 1-click EXIF-free WebP catalog thumbnail, and compile LOD0–LOD3 targets."
          )}
          badge={
            meshReport?.is_rigged
              ? `${meshReport.active_bone_count} ${t("mesh3d_bones_badge", "Rig Bones")}`
              : t("mesh3d_static_badge", "WebGL2 Hardware")
          }
          badgeIcon={t("icon_view_in_ar", "view_in_ar")}
          variant="accent"
        />

        <SidePanelFilterBar className="grid-cols-3 gap-2.5">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={tab === "viewport"}
            onClick={() => setTab("viewport")}
            icon={t("icon_3d_rotation", "3d_rotation")}
            value={meshReport ? `${meshReport.triangle_count}` : "3D"}
            label={t("mesh3d_tab_viewport", "3D Viewport & LODs")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={tab === "swatches"}
            onClick={() => setTab("swatches")}
            icon={t("icon_palette", "palette")}
            value={String(swatches.length)}
            label={t("mesh3d_tab_swatches", "Swatch Composer")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={tab === "compiler"}
            onClick={() => setTab("compiler")}
            icon={t("icon_precision_manufacturing", "precision_manufacturing")}
            value=".GLB"
            label={t("mesh3d_tab_compiler", "Blender .glb & Compiler")}
          />
        </SidePanelFilterBar>

        {/* Persistent Interactive WebGL2 3D Viewport */}
        <div className="rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] overflow-hidden flex flex-col">
          <div className="px-3.5 py-2.5 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 0 as ShaderMode, label: t("mesh3d_mode_pbr", "PBR Lit") },
                  { id: 1 as ShaderMode, label: t("mesh3d_mode_normals", "Normals") },
                  { id: 2 as ShaderMode, label: t("mesh3d_mode_uv", "UV Grid") },
                  { id: 3 as ShaderMode, label: t("mesh3d_mode_weights", "Bone Weights") },
                ]
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setShaderMode(m.id)}
                  className={`${VAULT_CHIP_CLASS} px-2.5 py-1 text-[10px] font-black uppercase tracking-widest cursor-pointer ${
                    shaderMode === m.id ? "text-[var(--accent)]" : "text-[var(--subtext)]"
                  }`}
                >
                  {m.label}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setWireframeOverlay((w) => !w)}
                className={`${VAULT_CHIP_CLASS} px-2.5 py-1 text-[10px] font-black uppercase tracking-widest cursor-pointer ${
                  wireframeOverlay ? "text-[var(--success)]" : "text-[var(--subtext)]"
                }`}
              >
                {t("mesh3d_wireframe_btn", "Wireframe")}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 ml-auto">
              {(
                [
                  { r: 1.0, label: "LOD0" },
                  { r: 0.5, label: "LOD1" },
                  { r: 0.25, label: "LOD2" },
                  { r: 0.125, label: "LOD3" },
                ]
              ).map((l) => (
                <button
                  key={l.label}
                  type="button"
                  onClick={() => setLodRatio(l.r)}
                  className={`${VAULT_CHIP_CLASS} px-2 py-1 text-[10px] font-mono font-bold cursor-pointer ${
                    lodRatio === l.r ? "text-[var(--accent)]" : "text-[var(--subtext)]"
                  }`}
                >
                  {l.label}
                </button>
              ))}

              <button
                type="button"
                onClick={() => {
                  setYaw(0.62);
                  setPitch(0.34);
                  setDistance(2.85);
                }}
                className={`${VAULT_CHIP_CLASS} px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-[var(--text)] cursor-pointer`}
              >
                {t("reset", "Reset")}
              </button>
            </div>
          </div>

          <canvas
            ref={canvasRef}
            onMouseDown={(e) => {
              dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
            }}
            onMouseMove={(e) => {
              if (!dragRef.current.active) return;
              const dx = e.clientX - dragRef.current.lastX;
              const dy = e.clientY - dragRef.current.lastY;
              dragRef.current.lastX = e.clientX;
              dragRef.current.lastY = e.clientY;
              setYaw((y) => y - dx * 0.01);
              setPitch((p) => Math.max(-1.45, Math.min(1.45, p + dy * 0.01)));
            }}
            onMouseUp={() => {
              dragRef.current.active = false;
            }}
            onMouseLeave={() => {
              dragRef.current.active = false;
            }}
            onWheel={(e) => {
              setDistance((d) => Math.max(0.8, Math.min(12.0, d + e.deltaY * 0.0025)));
            }}
            className="w-full h-[310px] cursor-grab active:cursor-grabbing select-none bg-[radial-gradient(circle_at_50%_40%,color-mix(in_srgb,var(--accent)_14%,transparent)_0%,color-mix(in_srgb,var(--bg)_48%,transparent)_78%)]"
          />

          {/* Bottom Swatch Quick Strip */}
          <div className="px-3.5 py-2.5 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {swatches.map((sw, idx) => (
                <button
                  key={sw.id}
                  type="button"
                  onClick={() => setActiveSwatchIdx(idx)}
                  className={`h-7 px-2.5 rounded-lg glass-surface border flex items-center gap-1.5 cursor-pointer ${
                    idx === activeSwatchIdx
                      ? "sa-glass-pill-active !border-[color-mix(in_srgb,var(--text)_34%,transparent)]"
                      : "border-[color-mix(in_srgb,var(--text)_14%,transparent)]"
                  }`}
                >
                  <span
                    className="w-3.5 h-3.5 rounded-full border border-white/30 shrink-0"
                    style={{ backgroundColor: sw.primary_hex }}
                  />
                  <span className="text-[10px] font-bold text-[var(--text)]">{sw.label}</span>
                </button>
              ))}
            </div>

            <div className="ml-auto">
              <ActionButton
                variant="primary"
                icon={t("icon_ios_share", "ios_share")}
                disabled={isCompilingMesh || !isDesktop()}
                onClick={() => void handleExportForBlender()}
              >
                {t("mesh3d_export_blender_btn", "Export .glb for Blender")}
              </ActionButton>
            </div>
          </div>
        </div>

        {tab === "viewport" && meshReport && (
          <UniversalGroup
            title={t("mesh3d_diag_group", "Geometry, Bounding Box & Rig Telemetry")}
            icon={t("icon_analytics", "analytics")}
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col">
                <span className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("mesh3d_stat_verts", "Vertices / Triangles")}
                </span>
                <span className="text-xs font-mono font-bold text-[var(--text)]">
                  {meshReport.vertex_count} / {meshReport.triangle_count}
                </span>
              </div>
              <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col">
                <span className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("mesh3d_stat_dims", "Dimensions (X × Y × Z)")}
                </span>
                <span className="text-xs font-mono font-bold text-[var(--text)]">
                  {meshReport.dimensions.map((d) => d.toFixed(2)).join(" × ")}
                </span>
              </div>
              <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col">
                <span className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("mesh3d_stat_format", "Source Format")}
                </span>
                <span className="text-xs font-mono font-bold text-[var(--accent)]">
                  {meshReport.format_kind}
                </span>
              </div>
              <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col">
                <span className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("mesh3d_stat_rig", "Skeleton Joints")}
                </span>
                <span className="text-xs font-mono font-bold text-[var(--text)]">
                  {meshReport.is_rigged ? meshReport.active_bone_count : 0}
                </span>
              </div>
            </div>
          </UniversalGroup>
        )}

        {tab === "swatches" && (
          <UniversalGroup
            title={t("mesh3d_swatch_group", "Multi-Swatch Material Composer & WebP Thumbnailer")}
            icon={t("icon_palette", "palette")}
          >
            <div className="flex flex-col gap-4">
              <input
                ref={texFileInputRef}
                type="file"
                accept="image/png,image/webp,image/jpeg"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const url = URL.createObjectURL(file);
                  const img = new Image();
                  img.onload = () => setCustomTextureImg(img);
                  img.src = url;
                }}
              />

              <div className="flex flex-wrap items-center gap-2">
                <ActionButton
                  variant="glass"
                  icon={t("icon_add", "add")}
                  onClick={() => {
                    const nextNum = swatches.length + 1;
                    const created: CreatorSwatchVariant = {
                      id: `swatch_0${nextNum}`,
                      label: `Variant ${nextNum}`,
                      primary_hex: "#A855F7",
                      secondary_hex: "#1E1B4B",
                      roughness: 0.4,
                      metallic: 0.2,
                    };
                    setSwatches((prev) => [...prev, created]);
                    setActiveSwatchIdx(swatches.length);
                  }}
                >
                  {t("mesh3d_add_swatch_btn", "Add Swatch Variant")}
                </ActionButton>

                <ActionButton
                  variant="glass"
                  icon={t("icon_texture", "texture")}
                  onClick={() => texFileInputRef.current?.click()}
                >
                  {t("mesh3d_bind_tex_btn", "Preview Albedo Texture")}
                </ActionButton>

                {swatches.length > 1 && (
                  <div className="ml-auto">
                    <ActionButton
                      variant="danger"
                      icon={t("icon_delete", "delete")}
                      onClick={() => {
                        setSwatches((prev) => prev.filter((_, i) => i !== activeSwatchIdx));
                        setActiveSwatchIdx(0);
                      }}
                    >
                      {t("remove", "Remove")}
                    </ActionButton>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t("mesh3d_swatch_label", "Swatch Name")}
                  </label>
                  <input
                    value={activeSwatch.label}
                    onChange={(e) => updateActiveSwatch({ label: e.target.value })}
                    className="h-10 glass-surface rounded-xl px-3.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t("mesh3d_primary_hex", "Primary Albedo Tint")}
                  </label>
                  <SanctuaryColorPicker
                    value={activeSwatch.primary_hex}
                    onChange={(nextHex) => updateActiveSwatch({ primary_hex: nextHex })}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t("mesh3d_secondary_hex", "Secondary Accent Tint")}
                  </label>
                  <SanctuaryColorPicker
                    value={activeSwatch.secondary_hex || "#1E293B"}
                    onChange={(nextHex) => updateActiveSwatch({ secondary_hex: nextHex })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex flex-col gap-2">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t("mesh3d_roughness_label", "Surface Roughness")} ({activeSwatch.roughness.toFixed(2)})
                  </label>
                  <Slider
                    min={0.05}
                    max={1}
                    step={0.05}
                    value={activeSwatch.roughness}
                    onChange={(e) => updateActiveSwatch({ roughness: Number(e.target.value) })}
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t("mesh3d_metallic_label", "Metallic Reflection")} ({activeSwatch.metallic.toFixed(2)})
                  </label>
                  <Slider
                    min={0}
                    max={1}
                    step={0.05}
                    value={activeSwatch.metallic}
                    onChange={(e) => updateActiveSwatch({ metallic: Number(e.target.value) })}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                <ActionButton
                  variant="glass"
                  icon={t("icon_save", "save")}
                  disabled={isSavingSwatches}
                  onClick={() => void handleCaptureWebpThumbnailAndSaveSwatches(false)}
                >
                  {t("mesh3d_save_swatches_btn", "Save Swatches")}
                </ActionButton>

                <ActionButton
                  variant="primary"
                  icon={t("icon_photo_camera", "photo_camera")}
                  disabled={isSavingSwatches}
                  onClick={() => void handleCaptureWebpThumbnailAndSaveSwatches(true)}
                >
                  {t(
                    "mesh3d_save_and_snap_webp_btn",
                    "Snap WebP Catalog Thumbnail & Save Swatches"
                  )}
                </ActionButton>
              </div>
            </div>
          </UniversalGroup>
        )}

        {tab === "compiler" && (
          <UniversalGroup
            title={t("mesh3d_compiler_group", "Blender glTF 2.0 (.glb) <-> Target Binary Geometry Compiler")}
            icon={t("icon_precision_manufacturing", "precision_manufacturing")}
          >
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t("mesh3d_target_fmt_label", "Target Geometry Output Format")}
                  </label>
                  <CustomDropdown
                    disableTint={true}
                    value={compileTargetFormat}
                    onChange={(vals: string[]) => {
                      if (vals[0]) setCompileTargetFormat(vals[0]);
                    }}
                    options={[
                      {
                        id: "GLB",
                        label: t("mesh3d_fmt_glb", "Khronos glTF 2.0 Binary (.glb — Blender Native)"),
                      },
                      {
                        id: "OBJ",
                        label: t("mesh3d_fmt_obj", "Wavefront Static Mesh (.obj)"),
                      },
                      {
                        id: "BINARY_ADAPTER",
                        label: t(
                          "mesh3d_fmt_binary_adapter",
                          "GameSchema Declarative Binary Mesh (mesh_rig_adapters)"
                        ),
                      },
                    ]}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t("mesh3d_out_path_label", "Compiled Output Path (Inside Dev/Sandbox)")}
                  </label>
                  <input
                    value={compileOutPath}
                    onChange={(e) => setCompileOutPath(e.target.value)}
                    placeholder={t("mesh3d_out_path_ph", "Dev/Sandbox/My3DMod/mesh.glb")}
                    className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <SidePanelPillToggle
                  checked={generateLodChain}
                  onChange={setGenerateLodChain}
                  label={t("mesh3d_toggle_lods", "Auto-Generate LOD1 (50%), LOD2 (25%) & LOD3")}
                  icon={t("icon_auto_graph", "auto_graph")}
                  variant="accent"
                />
                <SidePanelPillToggle
                  checked={recalcNormals}
                  onChange={setRecalcNormals}
                  label={t("mesh3d_toggle_normals", "Recalculate Smooth Area-Weighted Normals")}
                  icon={t("icon_flare", "flare")}
                  variant="accent"
                />
                <SidePanelPillToggle
                  checked={flipUvV}
                  onChange={setFlipUvV}
                  label={t("mesh3d_toggle_flip_v", "Flip UV Vertical Axis (1.0 - V)")}
                  icon={t("icon_swap_vert", "swap_vert")}
                  variant="accent"
                />
              </div>

              <SidePanelPillToggle
                checked={useCustomAdapter}
                onChange={setUseCustomAdapter}
                label={t(
                  "mesh3d_toggle_custom_adapter",
                  "Override Active GameSchema with Custom Binary Vertex/Rig Adapter JSON"
                )}
                icon={t("icon_data_object", "data_object")}
                variant="warning"
              />

              {useCustomAdapter && (
                <textarea
                  value={customAdapterJson}
                  onChange={(e) => setCustomAdapterJson(e.target.value)}
                  className="min-h-[180px] glass-surface rounded-xl p-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] custom-scrollbar"
                />
              )}

              <div className="flex justify-end">
                <ActionButton
                  variant="primary"
                  icon={t("icon_build_circle", "build_circle")}
                  disabled={isCompilingMesh || !isDesktop() || !compileOutPath.trim()}
                  onClick={() => void handleCompileTargetGeometry()}
                >
                  {isCompilingMesh
                    ? t("loading", "Loading...")
                    : t("mesh3d_compile_btn", "Compile Target Geometry & LODs")}
                </ActionButton>
              </div>
            </div>
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}
