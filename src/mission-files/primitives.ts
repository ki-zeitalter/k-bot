import type { Position } from "../simulation/index.ts";

export type JsonObject = Record<string, unknown>;

export function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

export function readPosition(
  value: unknown,
  path: string,
  errors: string[],
): Position | undefined {
  if (!isPlainObject(value)) {
    errors.push(`${path}: must be an object with x, y, z`);
    return undefined;
  }
  const { x, y, z } = value;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) {
    errors.push(`${path}: x, y, z must be finite numbers`);
    return undefined;
  }
  return { x, y, z };
}

export function readNonEmptyField(
  value: unknown,
  path: string,
  errors: string[],
): string | undefined {
  if (!isNonEmptyString(value)) {
    errors.push(`${path}: must be a non-empty string`);
    return undefined;
  }
  return value;
}

export function readStringField(
  value: unknown,
  path: string,
  errors: string[],
): string | undefined {
  if (typeof value !== "string") {
    errors.push(`${path}: must be a string`);
    return undefined;
  }
  return value;
}

export function readBooleanField(
  value: unknown,
  path: string,
  errors: string[],
): boolean | undefined {
  if (typeof value !== "boolean") {
    errors.push(`${path}: must be a boolean`);
    return undefined;
  }
  return value;
}

export function readIntegerField(
  value: unknown,
  path: string,
  errors: string[],
): number | undefined {
  if (!isInteger(value)) {
    errors.push(`${path}: must be an integer`);
    return undefined;
  }
  return value;
}

export function readFiniteField(
  value: unknown,
  path: string,
  errors: string[],
): number | undefined {
  if (!isFiniteNumber(value)) {
    errors.push(`${path}: must be a finite number`);
    return undefined;
  }
  return value;
}

export function readNonNegativeField(
  value: unknown,
  path: string,
  errors: string[],
): number | undefined {
  if (!isFiniteNumber(value) || value < 0) {
    errors.push(`${path}: must be a non-negative number`);
    return undefined;
  }
  return value;
}

export function readNullableNonEmptyField(
  value: unknown,
  path: string,
  errors: string[],
): string | null | undefined {
  if (value === null) return null;
  if (!isNonEmptyString(value)) {
    errors.push(`${path}: must be a non-empty string or null`);
    return undefined;
  }
  return value;
}
