-- Separate voluntary deletion from suspension.
-- PostgreSQL cannot use a newly added enum value in the same transaction.
ALTER TYPE "AccountStatus" ADD VALUE 'DELETED';
