import { Fragment, useEffect, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import {
  PointerLockControls,
  Environment,
  ContactShadows,
  Float,
  Html
} from '@react-three/drei'
import * as THREE from 'three'
import './App.css'

const API_BASE_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "")

// ========================================
// PLAYER CONTROLS
// ========================================

type TouchMoveInput = { x: number; y: number }
type TouchLookInput = { x: number; y: number }

function PlayerControls({
  touchMove,
  touchLook,
  isMobile
}: {
  touchMove: { current: TouchMoveInput }
  touchLook: { current: TouchLookInput }
  isMobile: boolean
}) {
  const { camera } = useThree()
  const keys = useRef<Record<string, boolean>>({})
  const direction = useRef(new THREE.Vector3())
  const forward = useRef(new THREE.Vector3())
  const right = useRef(new THREE.Vector3())

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      keys.current[e.code] = true
    }

    const up = (e: KeyboardEvent) => {
      keys.current[e.code] = false
    }

    const clear = () => {
      keys.current = {}
    }

    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', clear)

    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', clear)
    }
  }, [])

  useFrame((_, delta) => {
    const speed =
      keys.current['ShiftLeft'] || keys.current['ShiftRight'] ? 8 : 4

    forward.current.set(0, 0, -1)
    forward.current.applyQuaternion(camera.quaternion)
    forward.current.y = 0
    forward.current.normalize()

    right.current.set(1, 0, 0)
    right.current.applyQuaternion(camera.quaternion)
    right.current.y = 0
    right.current.normalize()

    if (isMobile) {
      camera.rotation.order = 'YXZ'
      camera.rotation.y -= touchLook.current.x * 0.004
      camera.rotation.x -= touchLook.current.y * 0.004
      camera.rotation.x = THREE.MathUtils.clamp(
        camera.rotation.x, -1.2, 1.2
      )
      touchLook.current.x = 0
      touchLook.current.y = 0
    }

    direction.current.set(0, 0, 0)

    if (keys.current['KeyW']) direction.current.add(forward.current)
    if (keys.current['KeyS']) direction.current.sub(forward.current)
    if (keys.current['KeyD']) direction.current.add(right.current)
    if (keys.current['KeyA']) direction.current.sub(right.current)

    if (isMobile) {
      direction.current.addScaledVector(forward.current, -touchMove.current.y)
      direction.current.addScaledVector(right.current, touchMove.current.x)
    }

    if (direction.current.lengthSq() > 0) {
      direction.current.normalize()
      camera.position.addScaledVector(
        direction.current,
        speed * Math.min(delta, 0.05)
      )
    }

    camera.position.y = 1.7
    camera.position.x = THREE.MathUtils.clamp(camera.position.x, -6, 6)
    camera.position.z = THREE.MathUtils.clamp(camera.position.z, -4, 4)
  })

  return null
}

function MobileControls({
  touchMove,
  touchLook
}: {
  touchMove: { current: TouchMoveInput }
  touchLook: { current: TouchLookInput }
}) {
  const [stick, setStick] = useState({ x: 0, y: 0 })
  const lookPointer = useRef<number | null>(null)
  const lastLook = useRef({ x: 0, y: 0 })

  const moveStick = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const dx = event.clientX - rect.left - rect.width / 2
    const dy = event.clientY - rect.top - rect.height / 2
    const distance = Math.hypot(dx, dy)
    const scale = distance > 42 ? 42 / distance : 1
    const x = dx * scale
    const y = dy * scale

    setStick({ x, y })
    touchMove.current.x = x / 42
    touchMove.current.y = y / 42
  }

  const resetStick = () => {
    setStick({ x: 0, y: 0 })
    touchMove.current.x = 0
    touchMove.current.y = 0
  }

  return (
    <div className="mobile-controls">
      <div
        className="mobile-look-zone"
        onPointerDown={event => {
          lookPointer.current = event.pointerId
          lastLook.current = { x: event.clientX, y: event.clientY }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={event => {
          if (lookPointer.current !== event.pointerId) return

          touchLook.current.x += event.clientX - lastLook.current.x
          touchLook.current.y += event.clientY - lastLook.current.y
          lastLook.current = { x: event.clientX, y: event.clientY }
        }}
        onPointerUp={() => { lookPointer.current = null }}
        onPointerCancel={() => { lookPointer.current = null }}
      />

      <div
        className="mobile-joystick"
        onPointerDown={event => {
          event.currentTarget.setPointerCapture(event.pointerId)
          moveStick(event)
        }}
        onPointerMove={event => {
          if (event.buttons !== 0) moveStick(event)
        }}
        onPointerUp={resetStick}
        onPointerCancel={resetStick}
      >
        <div
          className="mobile-joystick-knob"
          style={{
            transform: `translate(${stick.x}px, ${stick.y}px)`
          }}
        />
      </div>
    </div>
  )
}

// Все зарегистрированные шкатулки
const boxRegistry = new Map<number, THREE.Group>()

// Выбор шкатулки центральным лучом камеры
function BoxInteraction({
  setSelectedBox
}: {
  setSelectedBox: (id: number | null) => void
}) {
  const { camera } = useThree()
  const raycaster = useRef(new THREE.Raycaster())
  const center = useRef(new THREE.Vector2(0, 0))
  const currentSelection = useRef<number | null>(null)

  useFrame(() => {
    raycaster.current.setFromCamera(center.current, camera)

    let closestId: number | null = null
    let closestDistance = 4.5

    for (const [id, box] of boxRegistry.entries()) {
      if (!box) continue

      const hits = raycaster.current.intersectObject(box, true)
      const hit = hits[0]

      if (hit && hit.distance < closestDistance) {
        closestDistance = hit.distance
        closestId = id
      }
    }

    if (closestId !== currentSelection.current) {
      currentSelection.current = closestId
      setSelectedBox(closestId)
    }
  })

  return null
}

// ========================================
// INTERACTIVE MUSIC BOX
// ========================================

function MusicBox({
  position,
  number,
  selected,
  opened
}: {
  position: [number, number, number]
  number: number
  selected: boolean
  opened: boolean
}) {

  const boxRef = useRef<THREE.Group>(null!)
  const lidRef = useRef<THREE.Group>(null!)
  const crystalRef = useRef<THREE.Mesh>(null!)
  const materialRef = useRef<THREE.MeshStandardMaterial>(null!)

  // Регистрируем объект в общей системе взаимодействия
  useEffect(() => {
    boxRegistry.set(number, boxRef.current)

    return () => {
      boxRegistry.delete(number)
    }
  }, [number])

  // Анимация крышки и кристалла
  useFrame((_, delta) => {
    if (!boxRef.current) return

    if (lidRef.current) {
      const target = opened ? -1.75 : 0

      lidRef.current.rotation.x = THREE.MathUtils.damp(
        lidRef.current.rotation.x,
        target,
        7,
        delta
      )
    }

    if (materialRef.current) {
      materialRef.current.emissiveIntensity = selected ? 0.7 : 0.15
    }

    if (crystalRef.current) {
      crystalRef.current.rotation.y += delta
    }
  })

  return (
    <group ref={boxRef} position={position}>

      {/* Основной корпус */}
      <mesh position={[0, 0.35, 0]} castShadow>
        <boxGeometry args={[1.15, 0.7, 0.85]} />
        <meshStandardMaterial
          ref={materialRef}
          color="#542b19"
          roughness={0.27}
          metalness={0.25}
          emissive="#b87926"
          emissiveIntensity={0.15}
        />
      </mesh>

      {/* Золотое основание */}
      <mesh position={[0, 0.08, 0]}>
        <boxGeometry args={[1.2, 0.09, 0.9]} />
        <meshStandardMaterial
          color="#c28b37"
          metalness={0.85}
          roughness={0.22}
        />
      </mesh>

      {/* Декоративные углы */}
      {[-0.53, 0.53].map(x =>
        [-0.38, 0.38].map(z => (
          <mesh key={`${x}-${z}`} position={[x, 0.38, z]}>
            <sphereGeometry args={[0.065, 16, 16]} />
            <meshStandardMaterial
              color="#edc16b"
              metalness={0.9}
              roughness={0.2}
            />
          </mesh>
        ))
      )}

      {/* Крышка с вращением на петлях */}
      <group ref={lidRef} position={[0, 0.7, -0.4]}>

        <mesh position={[0, 0.12, 0.4]} castShadow>
          <boxGeometry args={[1.17, 0.18, 0.85]} />
          <meshStandardMaterial
            color="#754321"
            metalness={0.35}
            roughness={0.25}
          />
        </mesh>

        {/* Золотая окантовка */}
        <mesh position={[0, 0.22, 0.4]}>
          <boxGeometry args={[1.08, 0.035, 0.76]} />
          <meshStandardMaterial
            color="#e8b85c"
            metalness={0.9}
            roughness={0.2}
          />
        </mesh>

        {/* Центральный орнамент */}
        <mesh position={[0, 0.25, 0.4]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.2, 0.025, 12, 32]} />
          <meshStandardMaterial
            color="#f5d18a"
            metalness={0.9}
          />
        </mesh>
      </group>

      {/* Внутреннее свечение */}
      {opened && (
        <>
          <pointLight
            position={[0, 1.1, 0]}
            color="#ffbd55"
            intensity={12}
            distance={3}
          />

          <Float speed={2} floatIntensity={0.25}>
            <mesh ref={crystalRef} position={[0, 1.05, 0]}>
              <octahedronGeometry args={[0.18, 1]} />
              <meshStandardMaterial
                color="#ffe8a6"
                emissive="#ffae32"
                emissiveIntensity={3}
                metalness={0.8}
                roughness={0.15}
              />
            </mesh>
          </Float>
        </>
      )}

      {/* Подсказка взаимодействия — только на ПК */}
      {selected && !window.matchMedia('(pointer: coarse)').matches && (
        <Html position={[0, 1.5, 0]} center distanceFactor={7}>
          <div style={{
            background: 'rgba(20, 15, 10, 0.9)',
            border: '1px solid #d9ad60',
            borderRadius: '8px',
            padding: '9px 15px',
            color: '#ffe0a0',
            whiteSpace: 'nowrap',
            fontFamily: 'Georgia, serif',
            fontSize: '13px',
            pointerEvents: 'none'
          }}>
            [ E ] {opened ? 'Закрыть шкатулку' : 'Открыть шкатулку'}
            <div style={{
              fontSize: '10px',
              textAlign: 'center',
              opacity: 0.7,
              marginTop: '4px'
            }}>
              MUSIC BOX #{String(number).padStart(3, '0')}
            </div>
          </div>
        </Html>
      )}

    </group>
  )
}

// ========================================
// ROOM
// ========================================

function Room({
  selectedBox,
  openedBox
}: {
  selectedBox: number | null
  openedBox: number | null
}) {
  return (
    <>
      <color attach="background" args={['#111522']} />

      <ambientLight intensity={0.55} />

      <pointLight
        position={[0, 5, 1]}
        intensity={100}
        color="#ffcc88"
      />

      <directionalLight
        position={[-4, 7, 4]}
        intensity={2}
        castShadow
      />

      {/* Пол */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.05, 0]}
        receiveShadow
      >
        <planeGeometry args={[30, 30]} />
        <meshStandardMaterial
          color="#292631"
          roughness={0.3}
        />
      </mesh>

      {/* Задняя стена */}
      <mesh position={[0, 3, -5]}>
        <boxGeometry args={[14, 6, 0.3]} />
        <meshStandardMaterial color="#252333" />
      </mesh>

      {/* Боковые стены */}
      {[-7, 7].map(x => (
        <mesh key={x} position={[x, 3, 0]}>
          <boxGeometry args={[0.3, 6, 10]} />
          <meshStandardMaterial color="#332b35" />
        </mesh>
      ))}

      {/* Полки и шкатулки */}
      {[-3.5, 0, 3.5].map((x, i) => (
        <group key={x} position={[x, 0, -3.8]}>

          <mesh position={[0, 1.5, 0]} castShadow>
            <boxGeometry args={[2.8, 0.15, 0.8]} />
            <meshStandardMaterial color="#75472e" />
          </mesh>

          <mesh position={[0, 2.8, 0]} castShadow>
            <boxGeometry args={[2.8, 0.15, 0.8]} />
            <meshStandardMaterial color="#75472e" />
          </mesh>

          <MusicBox
            position={[-0.7, 0.9, 0]}
            number={i * 4 + 1}
            selected={selectedBox === i * 4 + 1}
            opened={openedBox === i * 4 + 1}
          />

          <MusicBox
            position={[0.7, 0.9, 0]}
            number={i * 4 + 2}
            selected={selectedBox === i * 4 + 2}
            opened={openedBox === i * 4 + 2}
          />

          <MusicBox
            position={[-0.7, 2.1, 0]}
            number={i * 4 + 3}
            selected={selectedBox === i * 4 + 3}
            opened={openedBox === i * 4 + 3}
          />

          <MusicBox
            position={[0.7, 2.1, 0]}
            number={i * 4 + 4}
            selected={selectedBox === i * 4 + 4}
            opened={openedBox === i * 4 + 4}
          />

        </group>
      ))}

      <ContactShadows
        position={[0, 0, 0]}
        opacity={0.4}
        scale={15}
        blur={2}
      />

      <Environment preset="sunset" />
    </>
  )
}


// ========================================
// GIFT CREATOR
// ========================================

type Mood = "love" | "nostalgia" | "dream" | "joy"
type BoxStyle = "classic" | "royal" | "crystal"

const moods: { id: Mood; name: string; symbol: string; description: string }[] = [
  { id: "love", name: "Любовь", symbol: "♡", description: "Тепло, нежность и близость" },
  { id: "nostalgia", name: "Ностальгия", symbol: "✧", description: "Воспоминания, которые живут в сердце" },
  { id: "dream", name: "Мечтательность", symbol: "☾", description: "Мир грёз и бесконечных возможностей" },
  { id: "joy", name: "Радость", symbol: "❀", description: "Свет, улыбки и счастливые мгновения" }
]

const boxStyles: { id: BoxStyle; name: string; description: string }[] = [
  { id: "classic", name: "Classic", description: "Тёплое дерево и золото" },
  { id: "royal", name: "Royal", description: "Королевский бордовый оттенок" },
  { id: "crystal", name: "Crystal", description: "Хрустальное сияние" }
]

function GiftCreator({ onBack }: { onBack: () => void }) {
  const [mood, setMood] = useState<Mood>("love")
  const [style, setStyle] = useState<BoxStyle>("classic")
  const [recipient, setRecipient] = useState("")
  const [message, setMessage] = useState("")
  const [music, setMusic] = useState<File | null>(null)
  const [audioUrl, setAudioUrl] = useState("")
  const [saved, setSaved] = useState(false)
  const [publicGiftUrl, setPublicGiftUrl] = useState("")
  const [saving, setSaving] = useState(false)

  const selectedMood = moods.find(item => item.id === mood)!
  const selectedStyle = boxStyles.find(item => item.id === style)!

  useEffect(() => {
    if (!music) {
      setAudioUrl("")
      return
    }

    const url = URL.createObjectURL(music)
    setAudioUrl(url)

    return () => URL.revokeObjectURL(url)
  }, [music])

  const createGift = async () => {
    setSaving(true)

    try {
      const response = await fetch(`${API_BASE_URL}/api/gifts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          recipient: recipient.trim(),
          message: message.trim(),
          mood,
          style,
          musicName: music?.name ?? "",
        }),
      })

      if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Ошибка сервера (${response.status}): ${errorText}`)
      }

      const result: {
        gift: GiftRecord
        token: string
        publicUrl: string
      } = await response.json()

      const gift: GiftRecord = {
        ...result.gift,
        publicToken: result.token,
      }

      if (music) {
        const formData = new FormData()
        formData.append("audio", music)

        const uploadResponse = await fetch(
          `${API_BASE_URL}/api/gifts/${encodeURIComponent(gift.id)}/audio`,
          {
            method: "POST",
            body: formData,
          }
        )

        if (!uploadResponse.ok) {
          const errorText = await uploadResponse.text()
          throw new Error(
            `Подарок создан, но загрузка музыки не удалась (${uploadResponse.status}): ${errorText}`
          )
        }

        gift.audioUrl = `${API_BASE_URL}/api/gifts/${encodeURIComponent(result.token)}/audio`

        // Локальная копия остаётся резервным вариантом.
        await saveGiftAudio(gift.id, music)
      }

      const existing = readSavedGifts()

      localStorage.setItem(
        "music-box-gifts",
        JSON.stringify([gift, ...existing])
      )

      setPublicGiftUrl(`${window.location.origin}/gift/${encodeURIComponent(result.token)}`)
      setSaved(true)
    } catch (error) {
      console.error("Не удалось создать подарок:", error)
      alert(
        error instanceof Error
          ? error.message
          : "Не удалось создать подарок."
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="creator">
      <header className="creator-header">
        <button className="back-button" onClick={onBack}>
          ← Universe
        </button>

        <div className="creator-brand">
          <div className="creator-logo">✧ MUSIC BOX UNIVERSE</div>
          <div className="creator-tagline">WE DON'T GIVE MUSIC. WE GIVE FEELINGS.</div>
        </div>

        <div className="creator-step">GIFT CREATOR · 01</div>
      </header>

      <div className="creator-layout">
        <section className="creator-form">
          <div className="section-intro">
            <div className="eyebrow">CREATE SOMETHING SPECIAL</div>
            <h1>Создай подарок,<br /><span>который почувствуют</span></h1>
            <p>Каждая шкатулка — это маленькая вселенная эмоций, созданная для одного человека.</p>
          </div>

          <section className="form-section">
            <div className="section-heading">
              <span className="step-number">01</span>
              <div>
                <h2>Выбери настроение</h2>
                <p>Какое чувство ты хочешь подарить?</p>
              </div>
            </div>

            <div className="mood-grid">
              {moods.map(item => (
                <button
                  key={item.id}
                  className={`mood-option ${mood === item.id ? "chosen" : ""}`}
                  onClick={() => { setMood(item.id); setSaved(false) }}
                >
                  <span className="mood-symbol">{item.symbol}</span>
                  <span className="mood-name">{item.name}</span>
                  <span className="mood-description">{item.description}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="form-section">
            <div className="section-heading">
              <span className="step-number">02</span>
              <div>
                <h2>Внешний вид</h2>
                <p>Выбери характер своей шкатулки.</p>
              </div>
            </div>

            <div className="style-options">
              {boxStyles.map(item => (
                <button
                  key={item.id}
                  className={`style-option ${item.id} ${style === item.id ? "chosen" : ""}`}
                  onClick={() => { setStyle(item.id); setSaved(false) }}
                >
                  <span className="style-preview">
                    <span>✧</span>
                  </span>
                  <span className="style-name">{item.name}</span>
                  <span className="style-description">{item.description}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="form-section">
            <div className="section-heading">
              <span className="step-number">03</span>
              <div>
                <h2>Для кого этот подарок?</h2>
                <p>Пусть он будет по-настоящему личным.</p>
              </div>
            </div>

            <label className="field-label" htmlFor="recipient">ИМЯ ПОЛУЧАТЕЛЯ</label>
            <input
              id="recipient"
              className="creator-input"
              value={recipient}
              onChange={e => { setRecipient(e.target.value); setSaved(false) }}
              placeholder="Кому ты хочешь подарить эмоции?"
              maxLength={60}
            />

            <label className="field-label" htmlFor="gift-message">ЛИЧНОЕ ПОСЛАНИЕ</label>
            <textarea
              id="gift-message"
              className="creator-textarea"
              value={message}
              onChange={e => { setMessage(e.target.value); setSaved(false) }}
              placeholder="Напиши несколько слов, которые хочется сохранить..."
              maxLength={500}
              rows={5}
            />
            <div className="character-count">{message.length} / 500</div>
          </section>

          <section className="form-section">
            <div className="section-heading">
              <span className="step-number">04</span>
              <div>
                <h2>Добавь музыку</h2>
                <p>Мелодия, которая станет частью воспоминания.</p>
              </div>
            </div>

            <label className="music-upload">
              <span className="upload-symbol">♫</span>
              <span className="upload-title">
                {music ? music.name : "Выбрать аудиофайл"}
              </span>
              <span className="upload-description">MP3, WAV, OGG и другие поддерживаемые браузером форматы</span>
              <input
                type="file"
                accept="audio/*"
                onChange={e => {
                  setMusic(e.target.files?.[0] ?? null)
                  setSaved(false)
                }}
              />
            </label>

            {audioUrl && (
              <audio className="audio-player" controls src={audioUrl} />
            )}
          </section>

          <button
            className="create-button"
            onClick={createGift}
            disabled={!recipient.trim() || !message.trim() || saving}
          >
            <span>✧</span> {saving ? "СОХРАНЕНИЕ..." : "СОЗДАТЬ МОЙ ПОДАРОК"}
          </button>

          {saved && (
            <div className="saved-message">
              ✧ Подарок сохранён в облаке!
              <span>Поделись этой ссылкой:</span>
              <a href={publicGiftUrl} target="_blank" rel="noopener noreferrer">
                {publicGiftUrl}
              </a>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(publicGiftUrl)
                    alert("Публичная ссылка скопирована!")
                  } catch {
                    window.prompt("Скопируй ссылку на подарок:", publicGiftUrl)
                  }
                }}
              >
                КОПИРОВАТЬ ССЫЛКУ
              </button>
            </div>
          )}
        </section>

        <aside className="preview-panel">
          <div className="preview-heading">
            <span>LIVE PREVIEW</span>
            <span className="preview-indicator">● LIVE</span>
          </div>

          <div className={`gift-preview mood-${mood} box-${style}`}>
            <div className="preview-orbit orbit-one" />
            <div className="preview-orbit orbit-two" />

            <div className="preview-stars">✦　 ·　 ✧　 ·　 ✦</div>

            <div className="preview-box">
              <div className="preview-box-glow" />
              <div className="preview-box-lid">
                <span>{selectedMood.symbol}</span>
              </div>
              <div className="preview-box-body">
                <span>✧</span>
              </div>
              <div className="preview-box-base" />
            </div>

            <div className="preview-mood">{selectedMood.name.toUpperCase()}</div>
            <div className="preview-recipient">
              {recipient.trim() ? `Для ${recipient.trim()}` : "Для особенного человека"}
            </div>
            <div className="preview-message">
              {message.trim() || "Здесь появятся твои самые искренние слова..."}
            </div>

            <div className="preview-music">
              <span>♫</span>
              {music ? music.name : "Твоя мелодия ещё не выбрана"}
            </div>

            <div className="preview-footer">A LITTLE UNIVERSE OF FEELINGS</div>
          </div>

          <div className="preview-caption">
            <span>ТВОЯ ШКАТУЛКА</span>
            <strong>{selectedStyle.name}</strong>
            <p>{selectedStyle.description}</p>
          </div>

          <div className="preview-note">
            <span>✧</span>
            <p>Представь, как получатель откроет эту шкатулку и услышит мелодию, которую ты выбрал специально для него.</p>
          </div>
        </aside>
      </div>
    </main>
  )
}


// ========================================
// MY GIFTS
// ========================================

type GiftRecord = {
  id: string
  recipient: string
  message: string
  mood: Mood
  style: BoxStyle
  musicName: string
  createdAt: string
  publicToken?: string
  audioUrl?: string
}



const AUDIO_DB_NAME = "music-box-audio"
const AUDIO_STORE_NAME = "files"

function openAudioDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(AUDIO_DB_NAME, 1)

    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(AUDIO_STORE_NAME)) {
        db.createObjectStore(AUDIO_STORE_NAME, { keyPath: "id" })
      }
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function saveGiftAudio(id: string, file: Blob): Promise<void> {
  const db = await openAudioDB()

  return new Promise((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE_NAME, "readwrite")
    tx.objectStore(AUDIO_STORE_NAME).put({ id, blob: file })
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error)
    }
  })
}

async function getGiftAudio(id: string): Promise<Blob | null> {
  const db = await openAudioDB()

  return new Promise((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE_NAME, "readonly")
    const request = tx.objectStore(AUDIO_STORE_NAME).get(id)

    request.onsuccess = () => {
      const result = request.result
      db.close()
      resolve(result?.blob ?? null)
    }
    request.onerror = () => {
      db.close()
      reject(request.error)
    }
  })
}

async function deleteGiftAudio(id: string): Promise<void> {
  const db = await openAudioDB()

  return new Promise((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE_NAME, "readwrite")
    tx.objectStore(AUDIO_STORE_NAME).delete(id)
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error)
    }
  })
}

function readSavedGifts(): GiftRecord[] {
  try {
    const data = JSON.parse(localStorage.getItem("music-box-gifts") || "[]")
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

const moodNames: Record<Mood, string> = {
  love: "Любовь",
  nostalgia: "Ностальгия",
  dream: "Мечтательность",
  joy: "Радость"
}

function MyGifts({
  onBack,
  onOpen
}: {
  onBack: () => void
  onOpen: (gift: GiftRecord) => void
}) {
  const [gifts, setGifts] = useState<GiftRecord[]>(readSavedGifts)
  const [serverGiftIds, setServerGiftIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest")
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(9)
  const [displayCheckError, setDisplayCheckError] = useState("")
  const gridRef = useRef<HTMLDivElement>(null)

  const filteredGifts = gifts
    .filter(gift => {
      const query = searchQuery.trim().toLocaleLowerCase()
      if (!query) return true

      return (
        (gift.recipient ?? "").toLocaleLowerCase().includes(query) ||
        (gift.message ?? "").toLocaleLowerCase().includes(query)
      )
    })
    .sort((a, b) => {
      const dateA = new Date(a.createdAt).getTime() || 0
      const dateB = new Date(b.createdAt).getTime() || 0
      return sortOrder === "newest" ? dateB - dateA : dateA - dateB
    })

  const totalPages = Math.max(1, Math.ceil(filteredGifts.length / pageSize))
  const safeCurrentPage = Math.min(currentPage, totalPages)
  const currentPageGifts = filteredGifts.slice(
    (safeCurrentPage - 1) * pageSize,
    safeCurrentPage * pageSize
  )

  const pageNumbers = Array.from(
    { length: totalPages },
    (_, index) => index + 1
  ).filter(page =>
    page === 1 ||
    page === totalPages ||
    Math.abs(page - safeCurrentPage) <= 2
  )

  useEffect(() => {
    if (loading) return

    const grid = gridRef.current
    const gallery = grid?.closest(".gallery")
    if (!grid || !gallery) return

    const updatePageSize = () => {
      const cards = Array.from(
        grid.querySelectorAll<HTMLElement>(".gift-card")
      )

      if (!cards.length) return

      const gridStyle = window.getComputedStyle(grid)
      const columns = gridStyle.gridTemplateColumns
        .split(" ")
        .filter(Boolean).length

      const rowGap = parseFloat(gridStyle.rowGap) || 0
      const maxCardHeight = Math.max(
        ...cards.map(card => card.getBoundingClientRect().height)
      )

      const gridTop = grid.getBoundingClientRect().top
      const galleryTop = gallery.getBoundingClientRect().top
      const availableHeight =
        gallery.clientHeight - (gridTop - galleryTop) - 190

      const rows = Math.max(
        1,
        Math.floor((availableHeight + rowGap) / (maxCardHeight + rowGap))
      )

      const nextPageSize = Math.max(1, columns * rows)

      setPageSize(previous =>
        previous === nextPageSize ? previous : nextPageSize
      )
    }

    updatePageSize()

    const observer = new ResizeObserver(updatePageSize)
    observer.observe(gallery)
    observer.observe(grid)

    window.addEventListener("resize", updatePageSize)

    return () => {
      observer.disconnect()
      window.removeEventListener("resize", updatePageSize)
    }
  }, [loading, gifts.length, searchQuery, sortOrder])

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages)
    }
  }, [currentPage, totalPages])

  useEffect(() => {
    if (loading) return

    const actualCount =
      gridRef.current?.querySelectorAll(".gift-card").length ?? 0
    const expectedCount = currentPageGifts.length

    if (actualCount !== expectedCount) {
      const error = `Проверка галереи: ожидалось ${expectedCount} карточек, отображается ${actualCount}.`
      console.error(error)
      setDisplayCheckError(previous => previous === error ? previous : error)
    } else {
      setDisplayCheckError(previous => previous === "" ? previous : "")
    }
  }, [currentPageGifts, loading])

  useEffect(() => {
    let cancelled = false

    const loadGifts = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/my/gifts`, {
        credentials: "include",
      })

        if (!response.ok) {
          throw new Error(`Ошибка загрузки подарков: ${response.status}`)
        }

        const serverGifts: GiftRecord[] = await response.json()

        if (cancelled) return

        const localGifts = readSavedGifts()
        const localById = new Map(
          localGifts.map(gift => [gift.id, gift])
        )

        const normalizedServerGifts = serverGifts.map(gift => ({
          ...gift,
          musicName: gift.musicName ?? "",
          ...(
            localById.has(gift.id)
              ? {
                  publicToken: localById.get(gift.id)?.publicToken,
                  audioUrl: gift.audioUrl ?? localById.get(gift.id)?.audioUrl,
                }
              : {}
          )
        }))

        const serverIds = new Set(
          normalizedServerGifts.map(gift => gift.id)
        )

        const localOnlyGifts = localGifts.filter(
          gift => !serverIds.has(gift.id)
        )

        setGifts([...normalizedServerGifts, ...localOnlyGifts])
        setServerGiftIds([...serverIds])
        setLoadError("")
      } catch (error) {
        console.error("Не удалось загрузить подарки:", error)

        if (!cancelled) {
          setLoadError("Не удалось загрузить подарки с сервера. Показаны локальные записи.")
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void loadGifts()

    return () => {
      cancelled = true
    }
  }, [])

  const copyGiftLink = async (gift: GiftRecord) => {
    if (!gift.publicToken) return

    const url = `${window.location.origin}/gift/${gift.publicToken}`

    try {
      await navigator.clipboard.writeText(url)
      alert("Публичная ссылка скопирована!")
    } catch {
      window.prompt("Скопируй ссылку на подарок:", url)
    }
  }

  const deleteGift = (id: string) => {
    if (serverGiftIds.includes(id)) return
    if (!confirm("Удалить этот локальный подарок?")) return

    const updated = gifts.filter(gift => gift.id !== id)
    localStorage.setItem("music-box-gifts", JSON.stringify(updated))

    void deleteGiftAudio(id).catch(error => {
      console.error("Не удалось удалить аудио:", error)
    })

    setGifts(updated)
  }

  return (
    <main className="gallery">
      <header className="creator-header">
        <button className="back-button" onClick={onBack}>← Universe</button>
        <div className="creator-brand">
          <div className="creator-logo">✧ MUSIC BOX UNIVERSE</div>
          <div className="creator-tagline">YOUR LITTLE UNIVERSE OF FEELINGS</div>
        </div>
        <button className="back-button" onClick={onBack}>
          Назад
        </button>
      </header>

      <div className="gallery-content">
        <div className="eyebrow">A COLLECTION OF MEMORIES</div>
        <h1>My <span>Gifts</span></h1>
        <p className="gallery-subtitle">
          Каждая шкатулка хранит маленькую историю.
        </p>

        {loading && (
          <p className="gallery-status">Синхронизация с сервером...</p>
        )}

        {loadError && (
          <p className="gallery-status">{loadError}</p>
        )}

        {gifts.length === 0 ? (
          <div className="gallery-empty">
            <div className="empty-symbol">✧</div>
            <h2>Здесь пока тихо...</h2>
            <p>Создай свою первую музыкальную шкатулку — и она появится здесь.</p>
            <button className="create-button" onClick={onBack}>
              ВЕРНУТЬСЯ ВО ВСЕЛЕННУЮ
            </button>
          </div>
        ) : (
          <>
            {gifts.length > 0 && (
              <div className="gallery-toolbar">
                <input
                  className="gallery-search"
                  type="search"
                  value={searchQuery}
                  onChange={event => {
                    setSearchQuery(event.target.value)
                    setCurrentPage(1)
                  }}
                  placeholder="Поиск по получателю или сообщению..."
                  aria-label="Поиск подарков"
                />

                <select
                  className="gallery-sort"
                  value={sortOrder}
                  onChange={event => {
                    setSortOrder(event.target.value as "newest" | "oldest")
                    setCurrentPage(1)
                  }}
                  aria-label="Сортировка подарков"
                >
                  <option value="newest">Сначала новые</option>
                  <option value="oldest">Сначала старые</option>
                </select>

                <div className="gallery-results">
                  Найдено: {filteredGifts.length} из {gifts.length}
                </div>
              </div>
            )}

            {filteredGifts.length === 0 && gifts.length > 0 ? (
              <div className="gallery-empty">
                <h2>Ничего не найдено</h2>
                <p>Попробуй изменить поисковый запрос.</p>
              </div>
            ) : (
              <>
                <div className="gift-grid" ref={gridRef}>
                  {currentPageGifts.map(gift => (
                    <article className={`gift-card mood-${gift.mood}`} key={gift.id}>
                      <div className={`gift-card-art box-${gift.style}`}>
                        <span>✧</span>
                        <small>{moodNames[gift.mood] || "Особенное настроение"}</small>
                      </div>

                      <div className="gift-card-content">
                        <div className="gift-card-label">ПОДАРОК ДЛЯ</div>
                        <h2>{gift.recipient}</h2>
                        <p>{gift.message}</p>

                        {gift.musicName && (
                          <div className="gift-card-music">♫ {gift.musicName}</div>
                        )}

                        <div className="gift-card-actions">
                          <button onClick={() => onOpen(gift)}>
                            ✧ ОТКРЫТЬ ПОДАРОК
                          </button>

                          {gift.publicToken && (
                            <button
                              className="share-gift"
                              title="Скопировать публичную ссылку"
                              onClick={() => void copyGiftLink(gift)}
                            >
                              ↗ ССЫЛКА
                            </button>
                          )}

                          {!serverGiftIds.includes(gift.id) && (
                            <button
                              className="delete-gift"
                              title="Удалить локальный подарок"
                              onClick={() => deleteGift(gift.id)}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>

                {displayCheckError && (
                  <p className="gallery-status" role="alert">
                    {displayCheckError}
                  </p>
                )}

                {totalPages > 1 && (
                  <nav className="gallery-pagination" aria-label="Страницы подарков">
                    <button
                      className="gallery-page-button"
                      disabled={safeCurrentPage === 1}
                      onClick={() => setCurrentPage(page => Math.max(1, page - 1))}
                    >
                      ← Назад
                    </button>

                    {pageNumbers.map((page, index) => (
                      <Fragment key={page}>
                        {index > 0 && page - pageNumbers[index - 1] > 1 && (
                          <span className="gallery-page-dots" key={`dots-${page}`}>…</span>
                        )}
                        <button
                          key={page}
                          className={`gallery-page-button ${page === safeCurrentPage ? "active" : ""}`}
                          aria-current={page === safeCurrentPage ? "page" : undefined}
                          onClick={() => setCurrentPage(page)}
                        >
                          {page}
                        </button>
                      </Fragment>
                    ))}

                    <button
                      className="gallery-page-button"
                      disabled={safeCurrentPage === totalPages}
                      onClick={() => setCurrentPage(page => Math.min(totalPages, page + 1))}
                    >
                      Далее →
                    </button>
                  </nav>
                )}

                <div className="gallery-page-info">
                  Страница {safeCurrentPage} из {totalPages}
                  {" · "}
                  Показано {currentPageGifts.length} из {filteredGifts.length}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </main>
  )
}

// ========================================
// GIFT OPENING EXPERIENCE
// ========================================

function GiftExperience({
  gift,
  onBack,
  backLabel = "← МОИ ПОДАРКИ"
}: {
  gift: GiftRecord
  onBack: () => void
  backLabel?: string
}) {
  const [opened, setOpened] = useState(false)
  const [audioUrl, setAudioUrl] = useState("")
  const [isPlaying, setIsPlaying] = useState(false)
  const [volume, setVolume] = useState(0.7)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const audioRef = useRef<HTMLAudioElement>(null)
  const fallbackAttempted = useRef(false)
  const localAudioUrlRef = useRef("")
  const audioGenerationRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    ++audioGenerationRef.current

    fallbackAttempted.current = false
    setAudioUrl("")

    if (opened && gift.musicName) {
      if (gift.audioUrl) {
        setAudioUrl(gift.audioUrl)
      } else {
        fallbackAttempted.current = true

        getGiftAudio(gift.id)
          .then(blob => {
            if (!blob || cancelled) return

            const url = URL.createObjectURL(blob)
            localAudioUrlRef.current = url
            setAudioUrl(url)
          })
          .catch(error => {
            console.error("Не удалось загрузить музыку подарка:", error)
          })
      }
    }

    return () => {
      cancelled = true
      audioGenerationRef.current++

      if (localAudioUrlRef.current) {
        URL.revokeObjectURL(localAudioUrlRef.current)
        localAudioUrlRef.current = ""
      }
    }
  }, [opened, gift.id, gift.musicName, gift.audioUrl])

  const handleAudioError = async () => {
    if (fallbackAttempted.current) {
      console.error("Не удалось воспроизвести музыку подарка.")
      return
    }

    fallbackAttempted.current = true
    const generation = audioGenerationRef.current

    try {
      const blob = await getGiftAudio(gift.id)
      if (generation !== audioGenerationRef.current || !blob) {
        console.error("Локальная копия музыки подарка не найдена.")
        return
      }

      const localUrl = URL.createObjectURL(blob)
      localAudioUrlRef.current = localUrl
      setAudioUrl(localUrl)
    } catch (error) {
      console.error("Не удалось загрузить резервную копию музыки:", error)
    }
  }

  return (
    <main className={`gift-experience mood-${gift.mood} ${opened ? "is-opened" : ""}`}>
      <button className="experience-back" onClick={onBack}>
        {backLabel}
      </button>

      <div className="experience-stars">✦　　·　　✧　　·　　✦</div>

      <div className="experience-content">
        <div className="experience-eyebrow">
          A LITTLE UNIVERSE OF FEELINGS
        </div>

        <h1>{opened ? `Для ${gift.recipient}` : "Для тебя..."}</h1>

        <p className="experience-intro">
          {opened ? "Один маленький мир. Одно большое чувство." : "Кто-то приготовил для тебя нечто особенное."}
        </p>

        <button
          className="opening-box"
          onClick={() => setOpened(value => !value)}
          aria-label={opened ? "Закрыть шкатулку" : "Открыть шкатулку"}
        >
          <span className="opening-glow" />
          <span className="opening-light">✧</span>
          <span className="opening-lid">
            <span>{gift.mood === "love" ? "♡" : gift.mood === "dream" ? "☾" : "✧"}</span>
          </span>
          <span className="opening-body">
            <span className="opening-emblem">✧</span>
          </span>
          <span className="opening-base" />
        </button>

        <button
          className="open-gift-action"
          onClick={() => setOpened(value => !value)}
        >
          {opened ? "ЗАКРЫТЬ ШКАТУЛКУ" : "ОТКРЫТЬ ШКАТУЛКУ"}
        </button>

        <div className={`gift-reveal ${opened ? "visible" : ""}`}>
          <div className="reveal-divider">✧ ───────── ✧</div>
          <div className="reveal-mood">{moodNames[gift.mood] || "Особенное настроение"}</div>
          <p className="reveal-message">{gift.message}</p>

          {gift.musicName && (
            <div className="reveal-music">
              <span>♫</span>
              <div>
                <small>МЕЛОДИЯ ЭТОГО ПОДАРКА</small>
                <p>{gift.musicName}</p>
                {audioUrl && (
                  <div className="custom-audio-player">
                    <audio
                      ref={audioRef}
                      src={audioUrl}
                      autoPlay
                      onError={handleAudioError}
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onLoadedMetadata={() => {
                        const audio = audioRef.current
                        if (audio) {
                          setDuration(Number.isFinite(audio.duration) ? audio.duration : 0)
                          setCurrentTime(audio.currentTime)
                        }
                      }}
                      onDurationChange={() => {
                        const audio = audioRef.current
                        if (audio) setDuration(Number.isFinite(audio.duration) ? audio.duration : 0)
                      }}
                      onTimeUpdate={() => {
                        const audio = audioRef.current
                        if (audio) setCurrentTime(audio.currentTime)
                      }}
                      onEnded={() => {
                        setIsPlaying(false)
                        setCurrentTime(0)
                      }}
                      onVolumeChange={() => {
                        if (audioRef.current) setVolume(audioRef.current.volume)
                      }}
                    />

                    <button
                      className={`custom-audio-play ${isPlaying ? "is-playing" : ""}`}
                      onClick={() => {
                        const audio = audioRef.current
                        if (!audio) return
                        if (audio.paused) {
                          void audio.play().catch(error =>
                            console.error("Не удалось воспроизвести музыку:", error)
                          )
                        } else {
                          audio.pause()
                        }
                      }}
                      aria-label={isPlaying ? "Пауза" : "Воспроизвести"}
                    >
                      {isPlaying ? "Ⅱ" : "▶"}
                    </button>

                    <div className="custom-audio-info">
                      <span className={`custom-audio-note ${isPlaying ? "is-playing" : ""}`}>♫</span>
                      <span>{isPlaying ? "СЕЙЧАС ИГРАЕТ" : "МЕЛОДИЯ ПОДАРКА"}</span>
                    </div>

                    <div className="custom-audio-timeline">
                      <span>
                        {Math.floor(currentTime / 60)}:{String(Math.floor(currentTime % 60)).padStart(2, "0")}
                      </span>
                      <input
                        type="range"
                        min="0"
                        max={duration || 0}
                        step="0.1"
                        value={Math.min(currentTime, duration || 0)}
                        disabled={!duration}
                        aria-label="Позиция воспроизведения"
                        onChange={event => {
                          const nextTime = Number(event.target.value)
                          if (audioRef.current) {
                            audioRef.current.currentTime = nextTime
                            setCurrentTime(nextTime)
                          }
                        }}
                      />
                      <span>
                        {Math.floor(duration / 60)}:{String(Math.floor(duration % 60)).padStart(2, "0")}
                      </span>
                    </div>

                    <label className="custom-audio-volume">
                      <span>♪</span>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.01"
                        value={volume}
                        aria-label="Громкость"
                        onChange={event => {
                          const nextVolume = Number(event.target.value)
                          setVolume(nextVolume)
                          if (audioRef.current) audioRef.current.volume = nextVolume
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="reveal-signature">
            С теплом и самыми добрыми чувствами ✧
          </div>
        </div>
      </div>

      <div className="experience-footer">MUSIC BOX UNIVERSE · WE GIVE FEELINGS</div>
    </main>
  )
}


// ========================================
// MAIN APPLICATION
// ========================================

export default function App() {
  const [mode, setMode] = useState<"universe" | "creator" | "gallery" | "gift">("universe")
  const [selectedBox, setSelectedBox] = useState<number | null>(null)
  const [openedBox, setOpenedBox] = useState<number | null>(null)
  const [selectedGift, setSelectedGift] = useState<GiftRecord | null>(null)
  const [giftCount, setGiftCount] = useState(() => readSavedGifts().length)
  const isPublicGiftRoute = /^\/gift\/[^/]+\/?$/.test(window.location.pathname)
  const [authStatus, setAuthStatus] = useState<"checking" | "authenticated" | "unauthenticated">(
    isPublicGiftRoute ? "authenticated" : "checking"
  )
  const [showOwnerLogin, setShowOwnerLogin] = useState(false)
  const [loginPassword, setLoginPassword] = useState("")
  const [loginError, setLoginError] = useState("")
  const [loginLoading, setLoginLoading] = useState(false)

  useEffect(() => {
    if (isPublicGiftRoute) return

    let cancelled = false

    const checkSession = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/auth/session`, {
          credentials: "include",
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const result: { authenticated: boolean } = await response.json()
        if (!cancelled) {
          setAuthStatus(result.authenticated ? "authenticated" : "unauthenticated")
        }
      } catch (error) {
        console.error("Не удалось проверить сессию:", error)
        if (!cancelled) {
          setAuthStatus("unauthenticated")
          setLoginError("Не удалось связаться с сервером. Проверьте подключение и попробуйте войти ещё раз.")
        }
      }
    }

    void checkSession()
    return () => {
      cancelled = true
    }
  }, [])

useEffect(() => {
  if (authStatus !== "authenticated" || mode !== "universe") return

  let cancelled = false

  const loadGiftCount = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/my/gifts`)

      if (!response.ok) throw new Error(`HTTP ${response.status}`)

      const serverGifts: GiftRecord[] = await response.json()
      const localGifts = readSavedGifts()
      const serverIds = new Set(serverGifts.map(gift => gift.id))
      const localOnly = localGifts.filter(gift => !serverIds.has(gift.id))

      if (!cancelled) {
        setGiftCount(serverGifts.length + localOnly.length)
      }
    } catch (error) {
      console.error("Не удалось обновить счётчик подарков:", error)

      if (!cancelled) {
        setGiftCount(readSavedGifts().length)
      }
    }
  }

  void loadGiftCount()

  return () => {
    cancelled = true
  }
}, [mode, authStatus])
  const [publicGift, setPublicGift] = useState<GiftRecord | null>(null)
  const [publicGiftStatus, setPublicGiftStatus] = useState<
    "idle" | "loading" | "error"
  >("idle")
  const [isMobile] = useState(
    () => window.matchMedia('(pointer: coarse)').matches
  )
  const touchMove = useRef<TouchMoveInput>({ x: 0, y: 0 })
  const touchLook = useRef<TouchLookInput>({ x: 0, y: 0 })

  useEffect(() => {
    const match = window.location.pathname.match(/^\/gift\/([^/]+)\/?$/)
    if (!match) return

    const token = match[1]
    let cancelled = false

    const loadPublicGift = async () => {
      setPublicGiftStatus("loading")

      try {
        const response = await fetch(
          `${API_BASE_URL}/api/gifts/${encodeURIComponent(token)}`
        )

        if (!response.ok) {
          throw new Error(`Подарок не найден: ${response.status}`)
        }

        const gift: GiftRecord = await response.json()

        if (!cancelled) {
          setPublicGift({
            ...gift,
            musicName: gift.musicName ?? "",
            audioUrl: gift.audioUrl
              ? new URL(gift.audioUrl, window.location.origin).toString()
              : undefined,
          })
          setPublicGiftStatus("idle")
        }
      } catch (error) {
        console.error("Не удалось загрузить публичный подарок:", error)
        if (!cancelled) setPublicGiftStatus("error")
      }
    }

    void loadPublicGift()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (selectedBox !== null && openedBox !== null && selectedBox !== openedBox) {
      setOpenedBox(null)
    }
  }, [selectedBox, openedBox])

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (isMobile || mode !== "universe" || e.code !== "KeyE" || e.repeat || selectedBox === null) return
      e.preventDefault()
      setOpenedBox(current => current === selectedBox ? null : selectedBox)
    }

    window.addEventListener("keydown", handleKey)
    return () => window.removeEventListener("keydown", handleKey)
  }, [selectedBox, mode, isMobile])

  if (publicGiftStatus === "loading") {
    return (
      <main className="public-gift-status">
        <div className="experience-eyebrow">MUSIC BOX UNIVERSE</div>
        <h1>Открываем подарок...</h1>
        <p>Кто-то приготовил для тебя нечто особенное.</p>
      </main>
    )
  }

  if (publicGiftStatus === "error") {
    return (
      <main className="public-gift-status">
        <div className="experience-eyebrow">MUSIC BOX UNIVERSE</div>
        <h1>Подарок не найден</h1>
        <p>Возможно, ссылка неверна или подарок больше недоступен.</p>
        <button
          className="open-gift-action"
          onClick={() => {
            window.history.replaceState({}, "", "/")
            setPublicGiftStatus("idle")
          }}
        >
          ВЕРНУТЬСЯ ВО ВСЕЛЕННУЮ
        </button>
      </main>
    )
  }

  if (publicGift) {
    return (
      <GiftExperience
        gift={publicGift}
        backLabel="← ВО ВСЕЛЕННУЮ"
        onBack={() => {
          window.history.replaceState({}, "", "/")
          setPublicGift(null)
        }}
      />
    )
  }

  if (!isPublicGiftRoute && showOwnerLogin && authStatus === "checking") {
    return (
      <main className="owner-auth-page">
        <div className="owner-auth-card">
          <div className="experience-eyebrow">MUSIC BOX UNIVERSE</div>
          <h1>Проверяем доступ...</h1>
          <p>Подготавливаем вашу музыкальную комнату.</p>
        </div>
      </main>
    )
  }

  if (!isPublicGiftRoute && showOwnerLogin && authStatus === "unauthenticated") {
    return (
      <main className="owner-auth-page">
        <form
          className="owner-auth-card"
          onSubmit={async (event) => {
            event.preventDefault()
            if (loginLoading) return
            setLoginLoading(true)
            setLoginError("")

            try {
              const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ password: loginPassword }),
              })

              if (response.status === 401) {
                setLoginError("Неверный пароль.")
                return
              }
              if (!response.ok) throw new Error(`HTTP ${response.status}`)

              const result: { authenticated: boolean } = await response.json()
              if (!result.authenticated) throw new Error("Authentication failed")
              setLoginPassword("")
              setAuthStatus("authenticated")
              setShowOwnerLogin(false)
            } catch (error) {
              console.error("Ошибка входа:", error)
              setLoginError("Не удалось выполнить вход. Проверьте соединение и попробуйте снова.")
            } finally {
              setLoginLoading(false)
            }
          }}
        >
          <div className="experience-eyebrow">MUSIC BOX UNIVERSE</div>
          <h1>Ваша музыкальная комната</h1>
          <p>Введите пароль владельца, чтобы войти в свою вселенную.</p>
          <label className="owner-auth-label" htmlFor="owner-password">ПАРОЛЬ ВЛАДЕЛЬЦА</label>
          <input
            id="owner-password"
            className="owner-auth-input"
            type="password"
            autoComplete="current-password"
            value={loginPassword}
            onChange={(event) => setLoginPassword(event.target.value)}
            placeholder="Введите пароль"
            required
            autoFocus
          />
          {loginError && <div className="owner-auth-error" role="alert">{loginError}</div>}
          <button className="owner-auth-button" type="submit" disabled={loginLoading || !loginPassword}>
            {loginLoading ? "ВХОД..." : "ВОЙТИ В КОМНАТУ"}
          </button>
          <button
            className="owner-auth-button"
            type="button"
            onClick={() => setShowOwnerLogin(false)}
          >
            ВЕРНУТЬСЯ В ГОСТЕВУЮ КОМНАТУ
          </button>
        </form>
      </main>
    )
  }

  if (mode === "creator" && authStatus === "authenticated") {
    return <GiftCreator onBack={() => setMode("universe")} />
  }

  if (mode === "gallery" && authStatus === "authenticated") {
    return (
      <MyGifts
        onBack={() => setMode("universe")}
        onOpen={gift => {
          setSelectedGift(gift)
          setMode("gift")
        }}
      />
    )
  }

  if (mode === "gift" && selectedGift) {
    return <GiftExperience gift={selectedGift} onBack={() => setMode("gallery")} />
  }

  return (
    <main className="universe">
      <header className="interface">
        <div className="logo">✧ MUSIC BOX UNIVERSE</div>
        <div className="subtitle">A universe of feelings</div>

        {authStatus === "authenticated" ? (
          <>
            <button className="open-creator-button" onClick={() => setMode("creator")}>
              ✧ CREATE A GIFT
            </button>

            <button className="open-gallery-button" onClick={() => setMode("gallery")}>
              ♡ MY GIFTS ({giftCount})
            </button>
          </>
        ) : (
          <button className="open-gallery-button" onClick={() => setShowOwnerLogin(true)}>
            OWNER LOGIN
          </button>
        )}
      </header>

      <div className="hint">
        {isMobile
          ? "ДВИГАЙТЕСЬ И ИССЛЕДУЙТЕ МИР"
          : "WASD — перемещение | SHIFT — бег | E — взаимодействие"}
      </div>

      <div className={`crosshair ${
        selectedBox !== null ? "active" : ""
      } ${
        openedBox !== null ? "opened" : ""
      }`} />

      <Canvas
        shadows
        camera={{ position: [0, 1.7, 4], fov: 75 }}
        gl={{ antialias: true }}
      >
        <Room selectedBox={selectedBox} openedBox={openedBox} />
        <PlayerControls
          touchMove={touchMove}
          touchLook={touchLook}
          isMobile={isMobile}
        />
        <BoxInteraction setSelectedBox={setSelectedBox} />
        <PointerLockControls enabled={!isMobile} />
      </Canvas>

      {isMobile && (
        <MobileControls
          touchMove={touchMove}
          touchLook={touchLook}
        />
      )}

      {isMobile && selectedBox !== null && (
        <button
          className="mobile-open-button"
          onClick={() => {
            setOpenedBox(current =>
              current === selectedBox ? null : selectedBox
            )
          }}
        >
          {openedBox === selectedBox
            ? "ЗАКРЫТЬ ШКАТУЛКУ"
            : "ОТКРЫТЬ ШКАТУЛКУ"}
        </button>
      )}
    </main>
  )
}
