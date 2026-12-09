import "@/global.css"
import { QueryClientProvider } from "@tanstack/react-query"
import { DefaultTheme, Stack, ThemeProvider, usePathname } from "expo-router"
import * as SplashScreen from "expo-splash-screen"
import { StatusBar } from "expo-status-bar"
import { PostHogErrorBoundary, PostHogProvider } from "posthog-react-native"
import { type PropsWithChildren, useEffect } from "react"
import { Text, View } from "react-native"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { KeyboardProvider } from "react-native-keyboard-controller"
import { useReducedMotion } from "react-native-reanimated"

import { AnimatedSplashOverlay } from "@/components/animated-icon"
import { NetworkStatusBanner } from "@/components/feedback/network-status"
import { ToastHost } from "@/components/feedback/toast"
import { APP_ROUTES, AuthProvider, useAuth } from "@/features/auth"
import { HealthProvider, keepHealthPrefs, MealHealthSync } from "@/features/health"
import { HealthPrompt } from "@/features/health/components/health-prompt"
import { MealsProvider } from "@/features/meals"
import {
  keepReminderPrefs,
  notificationsSupported,
  ReminderSync,
  stopReminders,
} from "@/features/notifications"
import { clearStreakWidget, StreakWidgetSync } from "@/features/streak"
import { WatchBridge } from "@/features/watch"
import { KeepSettings, PrefetchExerciseLoops, WorkoutProvider } from "@/features/workout"
import { posthog } from "@/lib/analytics/posthog"
import { captureConsole } from "@/lib/dev/debug-log"
import { queryClient } from "@/lib/query/client"
import { Palette } from "@/theme"

// The palette is light-only (app.json sets userInterfaceStyle to light), so navigation never
// switches to a dark background behind light screens.
const LightTheme = {
  ...DefaultTheme,
  colors: { ...DefaultTheme.colors, background: Palette.background, card: Palette.background },
}

SplashScreen.preventAutoHideAsync()
captureConsole()

function ScreenTracker() {
  const pathname = usePathname()

  useEffect(() => {
    posthog?.screen(pathname)
  }, [pathname])

  return null
}

function AppRoot() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ThemeProvider value={LightTheme}>
          <GestureHandlerRootView style={{ flex: 1 }}>
            <KeyboardProvider>
              <ScreenTracker />
              <NetworkStatusBanner />
              <RootNavigator />
            </KeyboardProvider>
          </GestureHandlerRootView>
        </ThemeProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
}

function AccountProviders({ owner, children }: PropsWithChildren<{ owner: string }>) {
  // Reminder choices belong to the account, like its other settings.
  useEffect(() => keepReminderPrefs(owner), [owner])
  // As are the heart rate warning and syncing workouts to the phone's health app.
  useEffect(() => keepHealthPrefs(owner), [owner])
  return (
    <HealthProvider>
      <MealsProvider>
        <WorkoutProvider>
          <WatchBridge />
          <KeepSettings owner={owner} />
          <PrefetchExerciseLoops />
          <HealthPrompt />
          <MealHealthSync />
          {notificationsSupported ? <ReminderSync /> : null}
          <StreakWidgetSync />
          {children}
        </WorkoutProvider>
      </MealsProvider>
    </HealthProvider>
  )
}

function RootNavigator() {
  const { user, loading } = useAuth()
  const reduced = useReducedMotion()
  // Screens push with the platform transition. Task screens rise from the bottom, as modals do on
  // iOS and Android. Under Reduce Motion both cross-fade instead of sliding.
  const modalOptions = { animation: reduced ? "fade" : "slide_from_bottom" } as const
  // Reminders and the widget show this account's meals and streak, so both stop at sign-out.
  useEffect(() => {
    if (loading || user) return
    if (notificationsSupported) void stopReminders()
    clearStreakWidget()
  }, [loading, user])
  if (loading) return null
  const navigation = (
    <>
      <StatusBar style="dark" />
      <AnimatedSplashOverlay />
      <Stack
        screenOptions={{
          headerShown: false,
          animation: reduced ? "fade" : "default",
          contentStyle: { backgroundColor: Palette.background },
        }}
      >
        <Stack.Protected guard={!!user} redirectTo={APP_ROUTES.login}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="(settings)/account-data" />
          <Stack.Screen name="(settings)/body-profile" />
          <Stack.Screen name="(settings)/training" />
          <Stack.Screen name="(settings)/settings" />
          <Stack.Screen name="(settings)/notifications" />
          <Stack.Screen name="(settings)/app-icon" />
          <Stack.Screen name="(settings)/third-party-services" />
          <Stack.Screen name="(settings)/developer-options" />
          <Stack.Screen name="(settings)/developer-logs" />
          <Stack.Screen name="(details)/nutrition" />
          <Stack.Screen name="(details)/progress" />
          <Stack.Screen name="(modals)/capture" options={modalOptions} />
          <Stack.Screen name="(workout)/exercise-guide" />
          <Stack.Screen name="(workout)/exercise-preferences" />
          <Stack.Screen name="(workout)/training-weights" />
          <Stack.Screen name="(workout)/plan" />
          <Stack.Screen name="(workout)/routine" />
          <Stack.Screen name="(workout)/routine-edit" />
          <Stack.Screen name="(workout)/session" options={{ gestureEnabled: false }} />
          <Stack.Screen name="(workout)/workout-history/index" />
          <Stack.Screen name="(workout)/workout-history/[id]" />
          <Stack.Screen name="(details)/injuries" />
          <Stack.Screen name="(details)/meal" />
          <Stack.Screen name="(details)/meals-history" />
          <Stack.Screen name="(details)/meal-insights" />
          <Stack.Screen name="(details)/streak" />
          <Stack.Screen name="(modals)/add-item" options={modalOptions} />
          <Stack.Screen name="(modals)/review-item" options={modalOptions} />
          <Stack.Screen name="(modals)/replace-food" options={modalOptions} />
          <Stack.Screen name="(details)/watch" />
        </Stack.Protected>
        <Stack.Protected guard={!user} redirectTo={APP_ROUTES.home}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
      </Stack>
      <ToastHost />
    </>
  )
  return user ? (
    <AccountProviders key={user.id} owner={user.id}>
      {navigation}
    </AccountProviders>
  ) : (
    navigation
  )
}

function StartupErrorFallback() {
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        backgroundColor: Palette.background,
      }}
    >
      <Text style={{ color: "#111111", textAlign: "center" }}>
        Something went wrong while starting the app. Reopen it to try again.
      </Text>
    </View>
  )
}

export default function RootLayout() {
  const app = (
    <PostHogErrorBoundary fallback={<StartupErrorFallback />}>
      <AppRoot />
    </PostHogErrorBoundary>
  )

  return posthog ? (
    <PostHogProvider client={posthog} autocapture={{ captureScreens: false }}>
      {app}
    </PostHogProvider>
  ) : (
    app
  )
}
