"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listCredentials,
  createCredential,
  deleteCredential,
  type CredentialType,
  CREDENTIAL_TYPE_LABELS,
  CREDENTIAL_TYPE_COLORS,
} from "@/lib/credentials";
import {
  KeyRound,
  Plus,
  Trash2,
  Check,
  AlertTriangle,
  X,
  User,
  Lock,
  Key,
  FileKey,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PageHeader } from "@/components/ui/page-header";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import { EmptyState } from "@/components/ui/empty-state";

const CREDENTIAL_TYPES: { value: CredentialType; label: string; icon: typeof Key }[] = [
  { value: "USERNAME_PASSWORD", label: "Username & Password", icon: User },
  { value: "SECRET_TEXT", label: "Secret Text", icon: FileKey },
  { value: "SSH_KEY", label: "SSH Key", icon: Key },
  { value: "TOKEN", label: "Token", icon: Lock },
];

export default function CredentialsPage() {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // Create form
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newType, setNewType] = useState<CredentialType>("USERNAME_PASSWORD");
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newSecretText, setNewSecretText] = useState("");
  const [newSshKey, setNewSshKey] = useState("");
  const [newSshPassphrase, setNewSshPassphrase] = useState("");
  const [newToken, setNewToken] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const { data: credentials = [], isLoading } = useQuery({
    queryKey: ["credentials"],
    queryFn: listCredentials,
    refetchInterval: 5000,
  });

  const showSuccessMsg = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(null), 3000);
  };

  const resetForm = () => {
    setNewName("");
    setNewDescription("");
    setNewType("USERNAME_PASSWORD");
    setNewUsername("");
    setNewPassword("");
    setNewSecretText("");
    setNewSshKey("");
    setNewSshPassphrase("");
    setNewToken("");
    setShowCreate(false);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!newName.trim()) {
      setError("Credential name is required");
      return;
    }

    setIsCreating(true);
    try {
      await createCredential({
        name: newName.trim(),
        description: newDescription.trim(),
        type: newType,
        ...(newType === "USERNAME_PASSWORD" && { username: newUsername, password: newPassword }),
        ...(newType === "SECRET_TEXT" && { secretText: newSecretText }),
        ...(newType === "SSH_KEY" && { sshKey: newSshKey, sshPassphrase: newSshPassphrase }),
        ...(newType === "TOKEN" && { token: newToken }),
      });
      resetForm();
      showSuccessMsg("Credential created successfully");
      queryClient.invalidateQueries({ queryKey: ["credentials"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create credential");
    } finally {
      setIsCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteCredential(id);
      setDeleteConfirm(null);
      showSuccessMsg("Credential deleted successfully");
      queryClient.invalidateQueries({ queryKey: ["credentials"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete credential");
    }
  };

  const formatDate = (dateStr: string) => {
    if (!dateStr) return "—";
    const d = new Date(dateStr);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Credentials"
        description={`${credentials.length} credential${credentials.length !== 1 ? "s" : ""} stored`}
        icon={KeyRound}
      >
        <Button className="gap-2" onClick={() => setShowCreate(!showCreate)}>
          <Plus className="h-4 w-4" />
          Add Credential
        </Button>
      </PageHeader>

      <FeedbackAlert message={successMsg} type="success" />
      <FeedbackAlert message={error} type="error" onClose={() => setError(null)} />

      {/* Create form */}
      {showCreate && (
        <form onSubmit={handleCreate} className="border rounded-xl p-6 bg-card space-y-4">
          <h3 className="text-sm font-semibold text-foreground uppercase tracking-wider">New Credential</h3>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <label className="text-sm font-medium text-foreground">Name *</label>
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. docker-hub" className="h-10" />
            </div>
            <div className="grid gap-2">
              <label className="text-sm font-medium text-foreground">Type</label>
              <Select value={newType} onValueChange={(v) => setNewType(v as CredentialType)}>
                <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CREDENTIAL_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2 sm:col-span-2">
              <label className="text-sm font-medium text-foreground">Description</label>
              <Input value={newDescription} onChange={(e) => setNewDescription(e.target.value)} placeholder="Optional description" className="h-10" />
            </div>
          </div>

          {/* Type-specific fields */}
          <div className="border-t pt-4">
            {newType === "USERNAME_PASSWORD" && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-2">
                  <label className="text-sm font-medium text-foreground">Username</label>
                  <Input value={newUsername} onChange={(e) => setNewUsername(e.target.value)} placeholder="Username" className="h-10" />
                </div>
                <div className="grid gap-2">
                  <label className="text-sm font-medium text-foreground">Password</label>
                  <Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Password" className="h-10" />
                </div>
              </div>
            )}
            {newType === "SECRET_TEXT" && (
              <div className="grid gap-2">
                <label className="text-sm font-medium text-foreground">Secret</label>
                <Input type="password" value={newSecretText} onChange={(e) => setNewSecretText(e.target.value)} placeholder="Secret value" className="h-10" />
              </div>
            )}
            {newType === "SSH_KEY" && (
              <div className="grid gap-4">
                <div className="grid gap-2">
                  <label className="text-sm font-medium text-foreground">Private Key</label>
                  <textarea
                    value={newSshKey}
                    onChange={(e) => setNewSshKey(e.target.value)}
                    rows={5}
                    className="w-full rounded-lg border bg-muted/30 px-4 py-3 text-sm font-mono text-foreground resize-y focus:outline-none focus:ring-2 focus:ring-ring"
                    placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                    spellCheck={false}
                  />
                </div>
                <div className="grid gap-2">
                  <label className="text-sm font-medium text-foreground">Passphrase (optional)</label>
                  <Input type="password" value={newSshPassphrase} onChange={(e) => setNewSshPassphrase(e.target.value)} placeholder="Key passphrase" className="h-10" />
                </div>
              </div>
            )}
            {newType === "TOKEN" && (
              <div className="grid gap-2">
                <label className="text-sm font-medium text-foreground">Token</label>
                <Input type="password" value={newToken} onChange={(e) => setNewToken(e.target.value)} placeholder="API token or access token" className="h-10" />
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 pt-2">
            <Button type="submit" disabled={isCreating} className="gap-2">
              <KeyRound className="h-4 w-4" /> {isCreating ? "Creating..." : "Create Credential"}
            </Button>
            <Button type="button" variant="ghost" onClick={resetForm}>Cancel</Button>
          </div>
        </form>
      )}

      {/* Credentials table */}
      {isLoading ? (
        <div className="flex items-center justify-center h-40 text-muted-foreground">Loading...</div>
      ) : credentials.length === 0 && !showCreate ? (
        <EmptyState
          icon={KeyRound}
          title="No credentials yet"
          description="Store credentials securely to use in your pipelines — passwords, tokens, SSH keys."
          actionLabel="Add Credential"
          onAction={() => setShowCreate(true)}
        />
      ) : credentials.length > 0 ? (
        <div className="border rounded-xl overflow-hidden bg-card">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/30">
                <TableHead className="px-4 py-3">Name</TableHead>
                <TableHead className="px-4 py-3">Type</TableHead>
                <TableHead className="px-4 py-3 hidden md:table-cell">Description</TableHead>
                <TableHead className="px-4 py-3 hidden md:table-cell">Created</TableHead>
                <TableHead className="px-4 py-3 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {credentials.map((cred) => (
                <TableRow key={cred.id}>
                  <TableCell className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-muted-foreground shrink-0" />
                      <span className="text-sm font-medium text-foreground">{cred.name}</span>
                    </div>
                  </TableCell>
                  <TableCell className="px-4 py-3">
                    <Badge variant="outline" className={CREDENTIAL_TYPE_COLORS[cred.type] || ""}>
                      {CREDENTIAL_TYPE_LABELS[cred.type]}
                    </Badge>
                  </TableCell>
                  <TableCell className="px-4 py-3 hidden md:table-cell">
                    <span className="text-xs text-muted-foreground truncate max-w-[200px] block">{cred.description || "—"}</span>
                  </TableCell>
                  <TableCell className="px-4 py-3 hidden md:table-cell">
                    <span className="text-xs text-muted-foreground">{formatDate(cred.createdAt)}</span>
                  </TableCell>
                  <TableCell className="px-4 py-3 text-right">
                    {deleteConfirm === cred.id ? (
                      <div className="inline-flex items-center gap-2">
                        <span className="text-xs text-destructive">Delete?</span>
                        <Button size="sm" variant="destructive" className="h-7 text-xs px-2" onClick={() => handleDelete(cred.id)}>Yes</Button>
                        <Button size="sm" variant="ghost" className="h-7 text-xs px-2" onClick={() => setDeleteConfirm(null)}>No</Button>
                      </div>
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setDeleteConfirm(cred.id)}
                        className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
    </div>
  );
}
