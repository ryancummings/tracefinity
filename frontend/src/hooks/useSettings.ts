import { useSyncExternalStore } from 'react'
import { getSettings, subscribeSettings, type UserSettings } from '@/lib/settings'
import { getSyncStatus, subscribeSyncStatus, type SyncStatus } from '@/lib/settingsSync'

const NONE: UserSettings = {}

export function useSettings(): UserSettings {
  return useSyncExternalStore(subscribeSettings, getSettings, () => NONE)
}

export function useSettingsSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribeSyncStatus, getSyncStatus, () => 'off')
}
