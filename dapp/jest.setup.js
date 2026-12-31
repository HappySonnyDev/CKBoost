import '@testing-library/jest-dom'
import { TextDecoder, TextEncoder } from 'util'

global.TextDecoder = TextDecoder
global.TextEncoder = TextEncoder

// Mock CKB CCC library for testing
jest.mock('@ckb-ccc/connector-react', () => ({
  ccc: {
    ClientPublicTestnet: jest.fn().mockImplementation(() => ({
      // Mock client implementation
    })),
    Address: {
      fromString: jest.fn(),
    },
    Script: {
      from: jest.fn().mockImplementation((script) => ({
        hash: () => `0x${script.codeHash.slice(2, 10)}${script.args.slice(2, 10)}${'0'.repeat(48)}`,
      })),
    },
  },
}))

// Mock console.error for cleaner test output
const originalError = console.error
beforeAll(() => {
  console.error = (...args) => {
    if (
      typeof args[0] === 'string' &&
      args[0].includes('Warning: ReactDOM.render is no longer supported')
    ) {
      return
    }
    originalError.call(console, ...args)
  }
})

afterAll(() => {
  console.error = originalError
})

// JSDOM cannot load the external TinyMCE runtime or its editing frame.
jest.mock('./components/revamp/rich-text-surface', () => require('./test/mocks/tinymce-react'))
