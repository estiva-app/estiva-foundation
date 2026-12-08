/*
  CLAU-4: an app that resolves names by key (Ship) asks for the roster's keys
  and each listed person's own agent, which has no entry of its own (SPEC
  §2.1). The NIP-OA tag is signed as Estiva ID signs it.
*/
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { schnorr } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils'
import { namedProfilesOf, withAgentsOf } from '../dist/index.js'

const personSk = hexToBytes('01'.repeat(32))
const strangerSk = hexToBytes('03'.repeat(32))
const person = bytesToHex(schnorr.getPublicKey(personSk))
const agent = bytesToHex(schnorr.getPublicKey(hexToBytes('02'.repeat(32))))
const auth = (sk: Uint8Array) => ['auth', person, '', bytesToHex(schnorr.sign(sha256(utf8ToBytes(`nostr:agent-auth:${agent}:`)), sk))]
const agentProfile = (sk: Uint8Array) => ({ kind: 0, pubkey: agent, created_at: 1, content: '{"display_name":"Miky’s Claude","bot":true}', tags: [auth(sk)] })

describe('withAgentsOf', () => {
  it('adds a listed person’s own agent to the keys, and nothing for a tag its person never signed', () => {
    assert.deepEqual([...withAgentsOf(new Set([person]), namedProfilesOf([agentProfile(personSk)]).values())].sort(), [person, agent].sort())
    assert.deepEqual([...withAgentsOf(new Set([person]), namedProfilesOf([agentProfile(strangerSk)]).values())], [person])
    assert.deepEqual([...withAgentsOf(new Set(), namedProfilesOf([agentProfile(personSk)]).values())], [])
  })
})
