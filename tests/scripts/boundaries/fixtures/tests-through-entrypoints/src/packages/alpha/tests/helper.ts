// Breaks the rule: a package's tests import another package's lib/ instead of its entry point.
import { impl } from '@/packages/beta/lib/impl';

export const helper = impl;
