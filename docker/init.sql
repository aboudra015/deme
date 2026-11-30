-- Rôle applicatif ordinaire (ni SUPERUSER ni BYPASSRLS), propriétaire de la base.
CREATE ROLE deme LOGIN PASSWORD 'deme';
CREATE DATABASE deme OWNER deme;
