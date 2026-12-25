import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

type UnsavedChangesValue = {
  dirtySections: string[]
  setDirtySections: (sections: string[]) => void
}

const UnsavedChangesContext = createContext<UnsavedChangesValue>({
  dirtySections: [],
  setDirtySections: () => {},
})

export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const [dirtySections, setDirtySectionsState] = useState<string[]>([])

  useEffect(() => {
    if (!dirtySections.length) return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirtySections.length])

  const setDirtySections = useCallback((sections: string[]) => {
    setDirtySectionsState((current) => (
      current.length === sections.length && current.every((section, index) => section === sections[index])
        ? current
        : sections
    ))
  }, [])

  const value = useMemo<UnsavedChangesValue>(() => ({
    dirtySections,
    setDirtySections,
  }), [dirtySections, setDirtySections])

  return <UnsavedChangesContext value={value}>{children}</UnsavedChangesContext>
}

export function useUnsavedChanges() {
  return useContext(UnsavedChangesContext)
}
