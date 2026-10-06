create table "product_auth_user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null, "username" text unique, "displayUsername" text);

create table "product_auth_session" ("id" text not null primary key, "expires_at" date not null, "token" text not null unique, "created_at" date not null, "updated_at" date not null, "ip_address" text, "user_agent" text, "user_id" text not null references "product_auth_user" ("id") on delete cascade);

create table "product_auth_account" ("id" text not null primary key, "accountId" text not null, "provider_id" text not null, "user_id" text not null references "product_auth_user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updated_at" date not null);

create table "product_auth_verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);

create table "product_auth_rate_limit" ("id" text not null primary key, "key" text not null unique, "count" integer not null, "lastRequest" bigint not null);

create index "product_auth_session_user_id_idx" on "product_auth_session" ("user_id");

create index "product_auth_account_user_id_idx" on "product_auth_account" ("user_id");

create index "product_auth_verification_identifier_idx" on "product_auth_verification" ("identifier");
