/**
 * First import for regression scripts that load API modules.
 * Checks the database target, then blanks outbound provider credentials and
 * blocks non-loopback HTTP before those modules read configuration.
 */
import "./local-regression-guard-autorun.js";
import {
  blankOutboundCredentials,
  installLocalTestNetworkGuard,
  pinIsolatedLocalRedis
} from "./local-regression-guard.js";

blankOutboundCredentials();
installLocalTestNetworkGuard();
pinIsolatedLocalRedis();
