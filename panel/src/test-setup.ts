// Every test starts with an empty tab session: the composer restores its words and marks from it.
import { beforeEach } from 'vitest'

beforeEach(() => {
  sessionStorage.clear()
})
