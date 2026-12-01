import { Float, Sparkles } from "@react-three/drei"
// Metro picks fiber's and drei's `react-native` builds on iOS and Android, and the DOM builds on web.
import { Canvas, useFrame } from "@react-three/fiber"
import { useRef, type ReactNode } from "react"
import { MathUtils, type Group, type Mesh, type MeshBasicMaterial } from "three"

import { Palette as C } from "@/theme"

const PROTEIN = C.accent
const CARBS = "#E0A43A"
const FAT = C.accentSoft
const PLATE = C.background

/** Grows the scene in from nothing, easing to full size, instead of popping in. */
function Arrive({ children }: { children: ReactNode }) {
  const ref = useRef<Group>(null)
  useFrame((_, delta) => {
    const group = ref.current
    if (group) group.scale.setScalar(MathUtils.damp(group.scale.x, 1, 5, delta))
  })
  return (
    <group ref={ref} scale={0.001}>
      {children}
    </group>
  )
}

/** A ring that sweeps from the middle of the plate to its rim and fades, like a radar ping. */
function ScanPulse({ offset }: { offset: number }) {
  const ring = useRef<Mesh>(null)
  const material = useRef<MeshBasicMaterial>(null)
  useFrame(({ clock }) => {
    const t = (clock.elapsedTime * 0.55 + offset) % 1
    ring.current?.scale.setScalar(0.15 + t * 1.05)
    if (material.current) material.current.opacity = (1 - t) * 0.9
  })
  return (
    <mesh ref={ring} rotation-x={Math.PI / 2} position-y={0.12}>
      <torusGeometry args={[1, 0.022, 12, 96]} />
      <meshBasicMaterial ref={material} color={FAT} transparent depthWrite={false} />
    </mesh>
  )
}

/** One macro, orbiting the plate and bobbing as it goes. */
function MacroOrb({
  color,
  radius,
  speed,
  phase,
}: {
  color: string
  radius: number
  speed: number
  phase: number
}) {
  const ref = useRef<Mesh>(null)
  useFrame(({ clock }) => {
    const angle = clock.elapsedTime * speed + phase
    ref.current?.position.set(
      Math.cos(angle) * radius,
      0.45 + Math.sin(angle * 2) * 0.12,
      Math.sin(angle) * radius,
    )
  })
  return (
    <mesh ref={ref}>
      <sphereGeometry args={[0.13, 32, 32]} />
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={0.55}
        roughness={0.3}
      />
    </mesh>
  )
}

/** A soft mound of food: a flattened sphere sitting on the plate. */
function Food({
  color,
  position,
  scale,
}: {
  color: string
  position: [number, number, number]
  scale: [number, number, number]
}) {
  return (
    <mesh position={position} scale={scale}>
      <sphereGeometry args={[0.34, 32, 24]} />
      <meshStandardMaterial color={color} roughness={0.75} />
    </mesh>
  )
}

function Plate() {
  const spin = useRef<Group>(null)
  useFrame((_, delta) => {
    if (spin.current) spin.current.rotation.y += delta * 0.35
  })
  // Tipped toward the camera, so the top of the plate is in view.
  return (
    <group rotation-x={0.6}>
      <group ref={spin}>
        <mesh>
          <cylinderGeometry args={[1.15, 1, 0.12, 64]} />
          <meshStandardMaterial color={PLATE} roughness={0.35} />
        </mesh>
        <mesh rotation-x={Math.PI / 2} position-y={0.06}>
          <torusGeometry args={[1.1, 0.045, 16, 96]} />
          <meshStandardMaterial color={C.surface} roughness={0.25} />
        </mesh>
        <Food color="#7A9A55" position={[-0.38, 0.1, 0.2]} scale={[1.1, 0.45, 1]} />
        <Food color="#EBD9B4" position={[0.4, 0.1, 0.18]} scale={[1, 0.5, 1]} />
        <Food color="#B4583F" position={[0, 0.1, -0.42]} scale={[1.3, 0.45, 0.8]} />
        <ScanPulse offset={0} />
        <ScanPulse offset={0.5} />
      </group>
      <MacroOrb color={PROTEIN} radius={1.45} speed={1.1} phase={0} />
      <MacroOrb color={CARBS} radius={1.55} speed={1.1} phase={(Math.PI * 2) / 3} />
      <MacroOrb color={FAT} radius={1.35} speed={1.1} phase={(Math.PI * 4) / 3} />
    </group>
  )
}

/**
 * The 3D scene shown while a meal photo is analyzed. It fills its parent. Loaded lazily, as it
 * pulls in three.js.
 */
export default function MealScanScene() {
  return (
    <Canvas camera={{ position: [0, 0, 4.6], fov: 40 }}>
      <ambientLight intensity={0.7} />
      <directionalLight position={[2, 4, 3]} intensity={1.6} />
      <pointLight position={[-2, -1, 2]} intensity={6} color={PROTEIN} />
      <Arrive>
        <Float speed={1.6} rotationIntensity={0.25} floatIntensity={0.6}>
          <Plate />
        </Float>
        <Sparkles count={40} scale={[3.6, 2.6, 2]} size={2.5} speed={0.4} color={FAT} />
      </Arrive>
    </Canvas>
  )
}
