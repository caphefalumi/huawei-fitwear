import { useQueryClient } from "@tanstack/react-query"
import { Directory, File } from "expo-file-system"
import { router } from "expo-router"
import { useState } from "react"
import { StyleSheet, Text, View } from "react-native"

import { BackHeader, PageHeading, Screen } from "@/components/ui"
import { Pressable } from "@/components/ui/pressable"
import { Sheet, SheetActions } from "@/components/ui/sheet"
import { useAuth } from "@/features/auth"
import { workoutQueryKeys } from "@/features/workout/hooks/workout-hooks"
import { Palette as C } from "@/theme"

import { MenuGroup, MenuRow } from "../components/menu"
import { exportWorkoutArchive, importWorkoutArchive } from "../workout-portability"

export function AccountDataScreen() {
  const { user, deleteAccount, pending } = useAuth()
  const [confirming, setConfirming] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const [portabilityBusy, setPortabilityBusy] = useState(false)
  const [portabilityMessage, setPortabilityMessage] = useState<string | null>(null)

  const exportWorkouts = async () => {
    if (!user || portabilityBusy) return
    setPortabilityBusy(true)
    setPortabilityMessage(null)
    try {
      const archive = await exportWorkoutArchive(user.id)
      const directory = await Directory.pickDirectoryAsync()
      const file = directory.createFile(
        `voochealth-workouts-${Date.now()}.json`,
        "application/json",
      )
      await file.write(archive.text)
      setPortabilityMessage(
        `Saved ${archive.completed} completed workouts.${archive.unfinished ? ` ${archive.unfinished} unfinished workouts were not included.` : ""}`,
      )
    } catch (error) {
      setPortabilityMessage(
        error instanceof Error ? error.message : "Could not export workouts. Please try again.",
      )
    } finally {
      setPortabilityBusy(false)
    }
  }

  const importWorkouts = async () => {
    if (!user || portabilityBusy) return
    setPortabilityBusy(true)
    setPortabilityMessage(null)
    try {
      const selection = await File.pickFileAsync({ mimeTypes: ["application/json", "text/plain"] })
      if (selection.canceled) return
      const count = await importWorkoutArchive(await selection.result.text(), user.id)
      setPortabilityMessage(
        `Imported ${count} completed workouts. Existing matching workouts were kept.`,
      )
    } catch (error) {
      setPortabilityMessage(
        error instanceof Error ? error.message : "Could not import workouts. Please try again.",
      )
    } finally {
      await queryClient.invalidateQueries({ queryKey: workoutQueryKeys.all(user.id) })
      setPortabilityBusy(false)
    }
  }

  const removeAccount = async () => {
    setDeleteError(null)
    try {
      await deleteAccount()
    } catch {
      setDeleteError("Could not delete your account. Try again.")
    }
  }

  return (
    <>
      <Screen>
        <BackHeader label="Profile" onPress={() => router.back()} />
        <PageHeading title="Account & privacy" />

        <MenuGroup title="Account">
          <View style={styles.emailRow}>
            <Text style={styles.emailLabel}>Email</Text>
            <Text selectable numberOfLines={1} ellipsizeMode="middle" style={styles.email}>
              {user?.email ?? "—"}
            </Text>
          </View>
        </MenuGroup>

        <MenuGroup title="Workout history">
          <MenuRow
            label={portabilityBusy ? "Working…" : "Export workout history"}
            onPress={() => void exportWorkouts()}
          />
          <MenuRow label="Import workout history" onPress={() => void importWorkouts()} />
        </MenuGroup>
        <Text style={[styles.consequence, styles.note]}>
          Export completed workouts to a JSON file, or import a VoocHealth workout file. Unfinished
          workouts are not included.
        </Text>
        {portabilityMessage ? (
          <Text accessibilityRole="alert" selectable style={styles.message}>
            {portabilityMessage}
          </Text>
        ) : null}

        <View style={styles.deleteArea}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Delete account"
            style={styles.deleteCard}
            onPress={() => setConfirming(true)}
          >
            <Text style={styles.deleteLabel}>Delete account</Text>
          </Pressable>
          <Text style={styles.consequence}>
            Permanently deletes your profile, health data, and plan.
          </Text>
        </View>
      </Screen>

      <Sheet visible={confirming} title="Delete your account?" onClose={() => setConfirming(false)}>
        <Text style={styles.confirmation}>
          Your profile, health data, and plan will be permanently deleted. This can't be undone.
        </Text>
        {deleteError ? (
          <Text accessibilityRole="alert" style={styles.deleteError}>
            {deleteError}
          </Text>
        ) : null}
        <SheetActions
          primaryLabel="Delete account"
          secondaryLabel="Cancel"
          primaryAccessibilityLabel="Confirm account deletion"
          onPrimary={() => void removeAccount()}
          onSecondary={() => setConfirming(false)}
          primaryDisabled={pending}
          secondaryDisabled={pending}
          busy={pending}
        />
      </Sheet>
    </>
  )
}

const styles = StyleSheet.create({
  emailRow: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  emailLabel: { fontSize: 15, fontWeight: "500", color: C.text },
  email: { flex: 1, textAlign: "right", fontSize: 14, color: C.textMuted },
  deleteArea: {
    marginTop: 12,
    gap: 8,
  },
  deleteCard: {
    minHeight: 56,
    paddingHorizontal: 16,
    justifyContent: "center",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#8B1E2D",
    backgroundColor: C.surface,
  },
  deleteLabel: {
    color: "#8B1E2D",
    fontSize: 15,
    fontWeight: "600",
  },
  consequence: {
    color: C.textMuted,
    fontSize: 12,
    lineHeight: 18,
  },
  /** Sits close under the list it explains. */
  note: { marginTop: -8 },
  message: {
    color: C.text,
    fontSize: 14,
    lineHeight: 20,
  },
  confirmation: {
    color: C.text,
    fontSize: 15,
    lineHeight: 22,
  },
  deleteError: {
    color: "#8B1E2D",
    fontSize: 14,
  },
})
