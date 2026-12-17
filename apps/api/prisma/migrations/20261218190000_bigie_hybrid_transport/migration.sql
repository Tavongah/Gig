-- Additive Bigie transport methods. Existing rows keep their current method and status.
-- Nothing here approves a profile, creates a vehicle, or turns motorized transport on.
ALTER TYPE "BigieTransportMethod" ADD VALUE IF NOT EXISTS 'BICYCLE';
ALTER TYPE "BigieTransportMethod" ADD VALUE IF NOT EXISTS 'BUS';
ALTER TYPE "BigieTransportMethod" ADD VALUE IF NOT EXISTS 'VAN';
ALTER TYPE "BigieTransportMethod" ADD VALUE IF NOT EXISTS 'TRUCK';
