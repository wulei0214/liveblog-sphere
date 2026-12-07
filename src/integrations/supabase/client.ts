
/**
 * Supabase 客户端（环境变量驱动）
 *
 * 历史说明：本文件此前由生成器写入并按死代码硬编码旧项目
 * `ppdgfbixivvdpxjhfuva`（该 ref 已暂停，且被 DECISION-BASELINE-V1.1 明确「不采用」）。
 * 现已改为环境变量驱动，**不再指向任何云端项目**。
 *
 * 配置（.env / .env.local，均不入库）：
 *   VITE_SUPABASE_URL=https://<your-poc-ref>.supabase.co
 *   VITE_SUPABASE_ANON_KEY=<anon/publishable key>
 *
 * 未配置时：使用 Supabase 本地开发默认地址（127.0.0.1:54321），任何云端调用都会失败。
 * 这是有意的 fail-loud 设计——宁可请求失败，也不静默连到错误的项目。
 */
import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';

const configuredUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const configuredKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

/** 是否已配置真实云端项目；UI 可据此提示，不应据此做安全判断 */
export const isSupabaseConfigured = Boolean(configuredUrl && configuredKey);

if (!isSupabaseConfigured) {
  console.warn(
    '[supabase] 未配置 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY：' +
      '不连接任何云端项目（本地演示模式）。配置方式见 .env.example。'
  );
}

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";

export const supabase = createClient<Database>(
  configuredUrl || 'http://127.0.0.1:54321',
  configuredKey || 'unconfigured-local-placeholder-key'
);
