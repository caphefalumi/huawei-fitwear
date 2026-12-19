const REPO = "caphefalumi/huawei-fitwear"
const WORKFLOW = "mobile-build.yml"
const BRANCH = "main"

const PET_STAGES = {
  baby: {
    img: "./assets/pet-baby.png",
    name: "Baby Voọc",
    desc: "Day 1–6 · Just starting out and cheering every logged meal and set",
  },
  young: {
    img: "./assets/pet-young.png",
    name: "Young Voọc",
    desc: "Day 7–13 · One full week of momentum unlocked",
  },
  grown: {
    img: "./assets/pet-grown.png",
    name: "Grown Voọc",
    desc: "Day 14–29 · Steady routine and consistent recovery habits",
  },
  legend: {
    img: "./assets/pet-legend.png",
    name: "Legend Voọc",
    desc: "30+ day streak · Crowned champion on your home widget",
  },
}

function formatBytes(bytes) {
  if (!bytes || Number.isNaN(bytes)) return "Latest"
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(iso) {
  if (!iso) return "Latest build"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "Latest build"
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

function setHref(selector, url) {
  if (!url) return
  document.querySelectorAll(selector).forEach((el) => {
    el.setAttribute("href", url)
  })
}

function setText(selector, text) {
  if (!text) return
  document.querySelectorAll(selector).forEach((el) => {
    el.textContent = text
  })
}

function applyBuildMetadata(meta) {
  if (!meta) return

  if (meta.android?.githubUrl) {
    setHref('[data-download="android-primary"]', meta.android.githubUrl)
    setHref('[data-download="android-github"]', meta.android.githubUrl)
  }
  if (meta.android?.nightlyUrl) {
    setHref('[data-download="android-nightly"]', meta.android.nightlyUrl)
  }
  if (meta.android?.sizeBytes) {
    setText("[data-android-size]", formatBytes(meta.android.sizeBytes))
  }

  if (meta.ios?.githubUrl) {
    setHref('[data-download="ios-primary"]', meta.ios.githubUrl)
    setHref('[data-download="ios-github"]', meta.ios.githubUrl)
  }
  if (meta.ios?.nightlyUrl) {
    setHref('[data-download="ios-nightly"]', meta.ios.nightlyUrl)
  }
  if (meta.ios?.sizeBytes) {
    setText("[data-ios-size]", formatBytes(meta.ios.sizeBytes))
  }

  if (meta.runUrl) {
    setHref("[data-build-run]", meta.runUrl)
    setHref("[data-build-run-footer]", meta.runUrl)
  }

  if (meta.headSha) {
    setText("[data-build-sha]", meta.headSha.slice(0, 7))
  }

  if (meta.createdAt) {
    const formatted = formatDate(meta.createdAt)
    setText("[data-build-date]", `Built ${formatted}`)
    setText("[data-build-timestamp]", formatted)
  }

  if (meta.runId) {
    setText("[data-build-status]", `Run #${meta.runId}`)
  }
}

async function fetchStaticBuild() {
  try {
    const res = await fetch("./latest-build.json", { cache: "no-store" })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

async function fetchLiveBuild() {
  const runsUrl = `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?branch=${BRANCH}&status=success&per_page=1`
  const runsRes = await fetch(runsUrl, {
    headers: { Accept: "application/vnd.github+json" },
  })
  if (!runsRes.ok) return null
  const runsData = await runsRes.json()
  const run = runsData.workflow_runs?.[0]
  if (!run) return null

  const artifactsRes = await fetch(run.artifacts_url, {
    headers: { Accept: "application/vnd.github+json" },
  })
  if (!artifactsRes.ok) return null
  const artifactsData = await artifactsRes.json()
  const artifacts = (artifactsData.artifacts ?? []).filter((item) => !item.expired)

  const android = artifacts.find((item) => item.name === "app-release.apk")
  const ios = artifacts.find((item) => item.name === "app-release.ipa")

  return {
    runId: run.id,
    runUrl: run.html_url,
    createdAt: run.created_at,
    headSha: run.head_sha,
    android: android
      ? {
          artifactId: android.id,
          name: android.name,
          sizeBytes: android.size_in_bytes,
          githubUrl: `https://github.com/${REPO}/actions/runs/${run.id}/artifacts/${android.id}`,
          nightlyUrl: `https://nightly.link/${REPO}/workflows/mobile-build/${BRANCH}/app-release.apk.zip`,
        }
      : null,
    ios: ios
      ? {
          artifactId: ios.id,
          name: ios.name,
          sizeBytes: ios.size_in_bytes,
          githubUrl: `https://github.com/${REPO}/actions/runs/${run.id}/artifacts/${ios.id}`,
          nightlyUrl: `https://nightly.link/${REPO}/workflows/mobile-build/${BRANCH}/app-release.ipa.zip`,
        }
      : null,
  }
}

function initWatchDemo() {
  const button = document.querySelector("[data-add-rep]")
  const watchReps = document.querySelector("[data-watch-reps]")
  const phoneReps = document.querySelector("[data-phone-reps]")
  const progress = document.querySelector("[data-phone-progress]")
  const badge = document.querySelector("[data-sync-badge]")
  const hr = document.querySelector("[data-hr-value]")
  if (!button || !watchReps || !phoneReps || !progress || !badge || !hr) return

  let reps = 10
  const target = 12
  let pulseTimer = null

  button.addEventListener("click", () => {
    reps = reps >= target ? 1 : reps + 1
    watchReps.textContent = String(reps)
    phoneReps.textContent = `${reps} / ${target} reps`
    progress.style.width = `${Math.round((reps / target) * 100)}%`
    hr.textContent = String(134 + (reps % 9))

    const latency = 178 + ((reps * 13) % 34)
    badge.textContent = `BLE · ${latency} ms`
    badge.classList.add("is-pulsing")
    if (pulseTimer) clearTimeout(pulseTimer)
    pulseTimer = setTimeout(() => badge.classList.remove("is-pulsing"), 280)
  })
}

function initPetSwitcher() {
  const tabs = document.querySelectorAll("[data-pet-stage]")
  const img = document.querySelector("[data-pet-img]")
  const name = document.querySelector("[data-pet-name]")
  const desc = document.querySelector("[data-pet-desc]")
  if (!tabs.length || !img || !name || !desc) return

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const stage = tab.getAttribute("data-pet-stage")
      const data = PET_STAGES[stage]
      if (!data) return

      tabs.forEach((btn) => {
        const active = btn === tab
        btn.classList.toggle("is-active", active)
        btn.setAttribute("aria-selected", String(active))
      })

      img.classList.add("is-switching")
      setTimeout(() => {
        img.setAttribute("src", data.img)
        img.setAttribute("alt", data.name)
        name.textContent = data.name
        desc.textContent = data.desc
        img.classList.remove("is-switching")
      }, 120)
    })
  })
}

function initReveal() {
  const nodes = document.querySelectorAll(".reveal")
  if (!("IntersectionObserver" in window)) {
    nodes.forEach((el) => el.classList.add("is-visible"))
    return
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible")
          observer.unobserve(entry.target)
        }
      })
    },
    { threshold: 0.12 },
  )

  nodes.forEach((el) => observer.observe(el))
}

async function init() {
  initWatchDemo()
  initPetSwitcher()
  initReveal()

  const fallback = await fetchStaticBuild()
  if (fallback) applyBuildMetadata(fallback)

  try {
    const live = await fetchLiveBuild()
    if (live) applyBuildMetadata(live)
  } catch {
    // Keep static latest-build.json values if GitHub API is rate-limited.
  }
}

init()
