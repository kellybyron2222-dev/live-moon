import * as THREE from "three";

export interface MoonUniforms {
  uColor: { value: THREE.Texture };
  uDisp: { value: THREE.Texture };
  uOverlay: { value: THREE.Texture };
  uOverlayMix: { value: number };
  uDispScale: { value: number };
  uDispRg8: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uClipNormal: { value: THREE.Vector3 };
  uClipConst: { value: number };
  uClipOn: { value: number };
  uOpacity: { value: number };
}

export function createMoonMaterial(
  color: THREE.Texture,
  displacement: THREE.Texture,
  overlay: THREE.Texture,
): THREE.ShaderMaterial {
  const uniforms: MoonUniforms = {
    uColor: { value: color },
    uDisp: { value: displacement },
    uOverlay: { value: overlay },
    uOverlayMix: { value: 0 },
    // LOLA relief is a few km on a 1737 km sphere; ×6 keeps craters readable.
    uDispScale: { value: 6 },
    uDispRg8: { value: 0 },
    uSunDir: { value: new THREE.Vector3(1, 0, 0) },
    uClipNormal: { value: new THREE.Vector3(1, 0, 0) },
    uClipConst: { value: 0 },
    uClipOn: { value: 0 },
    uOpacity: { value: 1 },
  };

  return new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    transparent: true,
    depthWrite: true,
    vertexShader: /* glsl */ `
      uniform sampler2D uDisp;
      uniform float uDispScale;
      uniform float uDispRg8;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vec4 packed = texture2D(uDisp, uv);
        float elevM;
        if (uDispRg8 > 0.5) {
          float hi = floor(packed.r * 255.0 + 0.5);
          float lo = floor(packed.g * 255.0 + 0.5);
          float uint16 = hi * 256.0 + lo;
          elevM = uint16 * 0.5 - 10000.0;
        } else {
          elevM = (packed.r - 0.45) * 8000.0;
        }
        float disp = (elevM / 1737400.0) * uDispScale;
        vec3 displaced = position + normal * disp;
        vec4 world = modelMatrix * vec4(displaced, 1.0);
        vWorld = world.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uColor;
      uniform sampler2D uOverlay;
      uniform float uOverlayMix;
      uniform vec3 uSunDir;
      uniform vec3 uClipNormal;
      uniform float uClipConst;
      uniform float uClipOn;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorld;
      void main() {
        float clipSide = dot(vWorld, normalize(uClipNormal));
        if (uClipOn > 0.5 && clipSide > uClipConst) discard;
        vec3 albedo = texture2D(uColor, vUv).rgb;
        vec3 overlay = texture2D(uOverlay, vUv).rgb;
        albedo = mix(albedo, overlay, uOverlayMix);
        float ndotl = dot(normalize(vNormalW), normalize(uSunDir));
        float day = smoothstep(-0.015, 0.045, ndotl);
        float lambert = max(ndotl, 0.0);
        vec3 lit = albedo * (0.08 + 1.05 * lambert);
        // Night fill keeps the unlit hemisphere readable; the day side stays much brighter.
        vec3 night = albedo * 0.22 + vec3(0.018, 0.022, 0.032);
        vec3 color = mix(night, lit, day);
        gl_FragColor = vec4(color, uOpacity);
      }
    `,
  });
}

export function moonUniforms(material: THREE.ShaderMaterial): MoonUniforms {
  return material.uniforms as unknown as MoonUniforms;
}
