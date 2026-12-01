'use client';

import React, { useId, useState } from 'react';
import type { AssistantConfigPublicDTO } from '@/server/assistant-config';

interface ProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  keyHint: string;
}

const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: '9router',
    label: '9Router',
    baseUrl: 'http://localhost:20128/v1',
    model: 'ag/gemini-3.8-flash-high',
    keyHint: 'sk-9router-...',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    keyHint: 'sk-proj-...',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
    keyHint: 'AIzaSy...',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'google/gemini-2.5-flash',
    keyHint: 'sk-or-v1-...',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    keyHint: 'sk-...',
  },
];

export interface AssistantConfigPanelProps {
  config: AssistantConfigPublicDTO | null;
  onBack: () => void;
  onUpdated: (next: AssistantConfigPublicDTO) => void;
}

export function AssistantConfigPanel({
  config,
  onBack,
  onUpdated,
}: AssistantConfigPanelProps) {
  const urlId = useId();
  const keyId = useId();
  const modelId = useId();

  const [baseUrl, setBaseUrl] = useState(
    config?.custom?.baseUrl || config?.env.baseUrl || 'http://localhost:20128/v1',
  );
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(
    config?.custom?.model || config?.env.model || 'ag/gemini-3.8-flash-high',
  );
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedBash, setCopiedBash] = useState(false);

  const activePreset = PROVIDER_PRESETS.find((p) => p.baseUrl === baseUrl.trim().replace(/\/+$/, ''));

  const envSnippet = `# Thêm vào file .env ở thư mục gốc dự án
AI_BASE_URL="${baseUrl.trim() || 'https://api.openai.com/v1'}"
AI_API_KEY="YOUR_API_KEY_HERE"
AI_MODEL_GENERATE="${model.trim() || 'gpt-4o-mini'}"
AI_MODEL_REVIEW="${model.trim() || 'gpt-4o-mini'}"`;

  async function handleTest() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/assistant/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: baseUrl.trim(),
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          model: model.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error?.message || `Lỗi kiểm tra (HTTP ${res.status}).`);
      }
      setFeedback({
        type: 'ok',
        text: `Kết nối thành công tới ${data.model}! Bạn có thể nhấn Lưu & Áp dụng.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/assistant/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: baseUrl.trim(),
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          model: model.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error?.message || `Không lưu được (HTTP ${res.status}).`);
      }
      onUpdated(data as AssistantConfigPublicDTO);
      setApiKey('');
      setFeedback({
        type: 'ok',
        text: 'Đã lưu mã hóa an toàn trên máy chủ và áp dụng ngay cho Chatbot.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/assistant/config', { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error?.message || 'Không khôi phục được cấu hình.');
      }
      const dto = data as AssistantConfigPublicDTO;
      onUpdated(dto);
      setBaseUrl(dto.env.baseUrl || 'http://localhost:20128/v1');
      setModel(dto.env.model || 'ag/gemini-3.8-flash-high');
      setApiKey('');
      setFeedback({ type: 'ok', text: 'Đã chuyển về cấu hình mặc định (.env) của hệ thống.' });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="u215-cfg" aria-label="Cấu hình Base URL, API Key và Model cho Chatbot">
      <div className="u215-cfg-head">
        <div>
          <h3>Cấu hình Key, Base URL &amp; Model</h3>
          <p>
            {config?.source === 'custom'
              ? `Đang dùng cấu hình riêng (${config.custom?.model}) · Key ${config.custom?.maskedKey}`
              : config?.source === 'env'
                ? `Đang dùng cấu hình .env hệ thống (${config.env.model})`
                : 'Chưa phát hiện AI Key trong .env — hãy nhập key bên dưới để kích hoạt.'}
          </p>
        </div>
        <button type="button" className="u215-cfg-back" onClick={onBack}>
          Quay lại chat
        </button>
      </div>

      <div className="u215-cfg-presets" role="group" aria-label="Mẫu nhà cung cấp AI phổ biến">
        {PROVIDER_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`u215-preset-chip${activePreset?.id === preset.id ? ' is-active' : ''}`}
            disabled={busy}
            onClick={() => {
              setBaseUrl(preset.baseUrl);
              setModel(preset.model);
              setFeedback(null);
            }}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <form className="u215-cfg-form" onSubmit={handleSave}>
        <div className="u215-cfg-field">
          <label htmlFor={urlId}>Base URL (OpenAI-compatible endpoint)</label>
          <input
            id={urlId}
            type="url"
            required
            placeholder="https://api.openai.com/v1"
            value={baseUrl}
            disabled={busy}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        </div>

        <div className="u215-cfg-field">
          <label htmlFor={keyId}>
            API Key{' '}
            {config?.custom?.hasKey && (
              <span className="u215-cfg-masked">(Đã lưu: {config.custom.maskedKey})</span>
            )}
          </label>
          <div className="u215-cfg-key-row">
            <input
              id={keyId}
              type={showKey ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              placeholder={
                config?.custom?.hasKey
                  ? 'Để trống nếu giữ nguyên Key hiện tại'
                  : activePreset?.keyHint || 'sk-...'
              }
              value={apiKey}
              disabled={busy}
              onChange={(e) => setApiKey(e.target.value)}
            />
            <button
              type="button"
              className="u215-cfg-eye"
              onClick={() => setShowKey((prev) => !prev)}
              aria-label={showKey ? 'Ẩn API Key' : 'Hiện API Key'}
            >
              {showKey ? 'Ẩn' : 'Hiện'}
            </button>
          </div>
        </div>

        <div className="u215-cfg-field">
          <label htmlFor={modelId}>Model ID</label>
          <input
            id={modelId}
            type="text"
            required
            placeholder="ag/gemini-3.8-flash-high hoặc gpt-4o-mini"
            value={model}
            disabled={busy}
            onChange={(e) => setModel(e.target.value)}
          />
        </div>

        {feedback && (
          <div
            className={`u215-cfg-msg ${feedback.type === 'ok' ? 'is-ok' : 'is-err'}`}
            role="status"
          >
            {feedback.text}
          </div>
        )}

        <div className="u215-cfg-actions">
          <button
            type="button"
            className="u215-cfg-btn ghost"
            disabled={busy || !baseUrl.trim() || !model.trim()}
            onClick={() => void handleTest()}
          >
            {busy ? 'Đang thử…' : 'Kiểm tra kết nối'}
          </button>
          <button
            type="submit"
            className="u215-cfg-btn primary"
            disabled={busy || !baseUrl.trim() || !model.trim()}
          >
            Lưu &amp; Áp dụng
          </button>
        </div>

        {config?.source === 'custom' && (
          <button
            type="button"
            className="u215-cfg-reset"
            disabled={busy}
            onClick={() => void handleReset()}
          >
            Dùng lại cấu hình mặc định (.env)
          </button>
        )}
      </form>

      <details className="u215-bash-guide">
        <summary>Cách thêm qua file .env / Terminal (Bash / PowerShell)</summary>
        <p className="u215-bash-note">
          Key lưu trên UI được mã hóa AES-256-GCM riêng phía server. Nếu muốn đặt mặc định toàn hệ
          thống bằng dòng lệnh / file <code>.env</code>:
        </p>
        <pre className="u215-bash-pre">
          <code>{envSnippet}</code>
        </pre>
        <button
          type="button"
          className="u215-cfg-btn ghost"
          onClick={() => {
            navigator.clipboard
              .writeText(envSnippet)
              .then(() => {
                setCopiedBash(true);
                window.setTimeout(() => setCopiedBash(false), 2000);
              })
              .catch(() => {});
          }}
        >
          {copiedBash ? 'Đã sao chép cấu hình .env' : 'Sao chép biến .env'}
        </button>
      </details>
    </div>
  );
}
