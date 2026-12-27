// Small helpers shared by API routes: JSON responses, error mapping,
// and the service factory (Supabase in production, memory for local demo).

import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { CommerceService } from "./commerce";
import { TwiggyError } from "./errors";
import { MemoryRepository } from "./memory-repo";
import type { Repository } from "./repository";
import { SupabaseRepository } from "./supabase-repo";
import type { Dish, Restaurant } from "./types";
import restaurantsData from "../../data/restaurants.json";
import dishesData from "../../data/dishes.json";

let repoSingleton: Repository | null = null;

export function getRepo(): Repository {
  if (repoSingleton) return repoSingleton;
  if (process.env.TWIGGY_DATA_MODE === "memory") {
    // Local demo/tests only: state dies with the process. Never on Vercel.
    repoSingleton = new MemoryRepository({
      restaurants: restaurantsData as Restaurant[],
      dishes: dishesData as Dish[],
    });
  } else {
    repoSingleton = new SupabaseRepository();
  }
  return repoSingleton;
}

let service: CommerceService | undefined;
export function getService(): CommerceService {
  // Integration tests use a deterministic restaurant-hours clock only in
  // disposable memory mode. It never affects Supabase deployments.
  const testNow = process.env.TWIGGY_DATA_MODE === "memory" ? process.env.TWIGGY_TEST_NOW : undefined;
  return service ??= new CommerceService(getRepo(), testNow ? () => new Date(testNow) : undefined);
}

export function ok(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function fail(err: unknown): NextResponse {
  if (err instanceof TwiggyError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message } },
      { status: err.httpStatus },
    );
  }
  if (err instanceof SyntaxError) {
    return NextResponse.json({ error: { code: "VALIDATION", message: "Invalid JSON." } }, { status: 400 });
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION",
          message: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
        },
      },
      { status: 400 },
    );
  }
  console.error(err);
  return NextResponse.json(
    { error: { code: "INTERNAL", message: "Something went wrong." } },
    { status: 500 },
  );
}
