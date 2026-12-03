"use client";

import React, { useState } from "react";
import { KeyRound, Loader2, ShieldCheck } from "lucide-react";
import {
  createCredential,
  updateCredential,
  type CredentialSummary,
  type CredentialType,
} from "@/lib/credentials";
import { getCredentialEnvPreview } from "@/lib/pipeline-validation";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface CredentialDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingCredential: CredentialSummary | null;
  onSaved: (message: string) => void;
}

const CREDENTIAL_TYPE_OPTIONS: { value: CredentialType; label: string }[] = [
  { value: "USERNAME_PASSWORD", label: "Username & Password" },
  { value: "SECRET_TEXT", label: "Secret Text" },
  { value: "SSH_KEY", label: "SSH Key" },
  { value: "TOKEN", label: "Token" },
];

function CredentialDialogForm({
  editingCredential,
  onClose,
  onSaved,
}: {
  editingCredential: CredentialSummary | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const isEditing = Boolean(editingCredential);

  const [name, setName] = useState(editingCredential?.name || "");
  const [description, setDescription] = useState(editingCredential?.description || "");
  const [type, setType] = useState<CredentialType>(
    editingCredential?.type || "USERNAME_PASSWORD"
  );
  const [username, setUsername] = useState(editingCredential?.username || "");
  const [password, setPassword] = useState("");
  const [secretText, setSecretText] = useState("");
  const [sshKey, setSshKey] = useState("");
  const [sshPassphrase, setSshPassphrase] = useState("");
  const [token, setToken] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const envPreview = name.trim()
    ? getCredentialEnvPreview(name.trim(), type)
    : [];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Credential name is required.");
      return;
    }

    setIsSaving(true);
    try {
      if (editingCredential) {
        // Omit blank secret fields on edit so existing encrypted secrets are preserved server-side.
        // Prevents masked placeholders from overwriting real stored credentials.
        await updateCredential(editingCredential.id, {
          name: name.trim(),
          description: description.trim(),
          ...(type === "USERNAME_PASSWORD" && {
            username,
            ...(password ? { password } : {}),
          }),
          ...(type === "SECRET_TEXT" && secretText ? { secretText } : {}),
          ...(type === "SSH_KEY" && {
            ...(sshKey ? { sshKey } : {}),
            ...(sshPassphrase ? { sshPassphrase } : {}),
          }),
          ...(type === "TOKEN" && token ? { token } : {}),
        });
        onSaved("Credential updated");
      } else {
        await createCredential({
          name: name.trim(),
          description: description.trim(),
          type,
          ...(type === "USERNAME_PASSWORD" && { username, password }),
          ...(type === "SECRET_TEXT" && { secretText }),
          ...(type === "SSH_KEY" && { sshKey, sshPassphrase }),
          ...(type === "TOKEN" && { token }),
        });
        onSaved("Credential created");
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save credential");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <FeedbackAlert message={error} type="error" onClose={() => setError(null)} />

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-foreground">Name *</label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. docker-hub"
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-foreground">Type</label>
          <Select
            value={type}
            onValueChange={(v) => setType(v as CredentialType)}
            disabled={isEditing}
          >
            <SelectTrigger className="h-9 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CREDENTIAL_TYPE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <label className="text-xs font-medium text-foreground">Description</label>
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional scope or usage note"
          />
        </div>
      </div>

      <div className="border-t border-border pt-4 space-y-3">
        {type === "USERNAME_PASSWORD" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Username</label>
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Registry username"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Password</label>
              <PasswordInput
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isEditing ? "Leave blank to keep current" : "Enter password"}
              />
            </div>
          </div>
        )}

        {type === "SECRET_TEXT" && (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">Secret Value</label>
            <PasswordInput
              value={secretText}
              onChange={(e) => setSecretText(e.target.value)}
              placeholder={isEditing ? "Leave blank to keep current secret" : "Enter secret value"}
            />
          </div>
        )}

        {type === "SSH_KEY" && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Private Key</label>
              <textarea
                value={sshKey}
                onChange={(e) => setSshKey(e.target.value)}
                rows={4}
                spellCheck={false}
                placeholder={
                  isEditing
                    ? "Leave blank to keep current private key"
                    : "-----BEGIN OPENSSH PRIVATE KEY-----"
                }
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs font-mono text-foreground resize-y focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/30"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                Passphrase (optional)
              </label>
              <PasswordInput
                value={sshPassphrase}
                onChange={(e) => setSshPassphrase(e.target.value)}
                placeholder={isEditing ? "Leave blank to keep current" : "Optional passphrase"}
              />
            </div>
          </div>
        )}

        {type === "TOKEN" && (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">Access Token</label>
            <PasswordInput
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={isEditing ? "Leave blank to keep current token" : "Enter API or Git token"}
            />
          </div>
        )}
      </div>

      {envPreview.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-surface-elevated/60 px-3 py-2.5 text-xs">
          <ShieldCheck className="h-4 w-4 text-status-success shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-medium text-foreground">
              Injected as <span className="font-mono">{envPreview.join(", ")}</span>
            </p>
            <p className="text-[11px] text-foreground-muted">
              Values are stored encrypted on the server and automatically masked in all run logs.
            </p>
          </div>
        </div>
      )}

      <DialogFooter className="bg-surface-elevated/60 border-t border-border">
        <Button type="button" variant="outline" onClick={onClose} disabled={isSaving}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSaving} className="gap-1.5">
          {isSaving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <KeyRound className="h-3.5 w-3.5" />
          )}
          {isSaving
            ? "Saving..."
            : isEditing
              ? "Save Changes"
              : "Create Credential"}
        </Button>
      </DialogFooter>
    </form>
  );
}

// Manage both creation and rotation of credentials inside one modal dialog keyed by credential ID.
// Ensures form state resets cleanly whenever switching between create and edit targets.
export function CredentialDialog({
  open,
  onOpenChange,
  editingCredential,
  onSaved,
}: CredentialDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg bg-surface border border-border">
        <DialogHeader>
          <DialogTitle>
            {editingCredential ? "Edit Credential" : "Add Credential"}
          </DialogTitle>
          <DialogDescription>
            {editingCredential
              ? "Update metadata or rotate secret values. Blank secret fields remain unchanged."
              : "Store encrypted credentials for pipeline execution."}
          </DialogDescription>
        </DialogHeader>
        <CredentialDialogForm
          key={editingCredential?.id || "new"}
          editingCredential={editingCredential}
          onClose={() => onOpenChange(false)}
          onSaved={onSaved}
        />
      </DialogContent>
    </Dialog>
  );
}
