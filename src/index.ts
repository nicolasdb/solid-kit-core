export {
  createAuth,
  discoverOidcIssuer,
  resolveOidcIssuer,
  clientIdFor,
  redirectUrlFrom,
  restoredAddress,
  type Auth,
  type AuthOptions,
  type LoginState,
  type SwitchTarget,
} from "./auth.js";
export {
  SolidAccount,
  defineSolidAccount,
  shortWebId,
  type SwitchChoice,
  type AccountLink,
  type SolidAccountProps,
  type SolidAccountEventMap,
} from "./account.js";
export { createIdentities, MAX_IDENTITIES, type Identities, type Identity } from "./identities.js";
