import latestBuild from "../../public/latest-build.json"

export interface ArtifactInfo {
  artifactId: number
  name: string
  sizeBytes: number
  githubUrl: string
  nightlyUrl: string
}

export interface BuildMetadata {
  repository: string
  workflow: string
  branch: string
  runId: number
  runUrl: string
  createdAt: string
  headSha: string
  android: ArtifactInfo | null
  ios: ArtifactInfo | null
}

export const LATEST_BUILD: BuildMetadata = latestBuild

export function formatBytes(bytes: number | undefined): string {
  if (!bytes || Number.isNaN(bytes)) return "Latest"
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function formatDate(iso: string | undefined): string {
  if (!iso) return "Latest build"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "Latest build"
  return (
    new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    }).format(date) + " UTC"
  )
}
