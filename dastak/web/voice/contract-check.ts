// Type-check only, never compiled: importing contracts/ from the build would emit JS into it.
import type { Command as ContractCommand } from '../../contracts/index.js';
import type { Command } from './engine.js';

type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

export const commandMatches: Equal<Command, ContractCommand> = true;
