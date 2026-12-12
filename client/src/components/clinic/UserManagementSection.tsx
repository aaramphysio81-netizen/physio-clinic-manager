import { useState, type FormEvent } from "react";
import { trpc } from "@/_core/trpc";

type UserRole = "staff" | "owner";

type ManagedUserRow = {
  id: string | number;
  name?: string | null;
  username?: string | null;
  email?: string | null;
  role?: string | null;
};

export function UserManagementSection() {
  const utils = trpc.useUtils();
  const { data: me } = trpc.auth.me.useQuery();

  const isOwner = me?.role === "owner";

  const authRouter = trpc.auth as unknown as {
    listUsers?: {
      useQuery: (
        input: undefined,
        opts?: { enabled?: boolean },
      ) => {
        data?: ManagedUserRow[];
        isLoading: boolean;
        error: { message: string } | null;
      };
    };
    createUser?: {
      useMutation: (opts?: {
        onSuccess?: () => Promise<void> | void;
        onError?: (err: { message: string }) => void;
      }) => {
        mutate: (input: {
          name: string | null;
          username?: string;
          email: string | null;
          password: string;
          role: UserRole;
        }) => void;
        isPending: boolean;
      };
    };
  };

  const usersQuery = authRouter.listUsers
    ? authRouter.listUsers.useQuery(undefined, { enabled: isOwner })
    : { data: [] as ManagedUserRow[], isLoading: false, error: null };

  const usersList = usersQuery.data;
  const isLoading = usersQuery.isLoading;
  const listError = usersQuery.error;

  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("staff");
  const [formError, setFormError] = useState<string | null>(null);

  const createUser = authRouter.createUser
    ? authRouter.createUser.useMutation({
        onSuccess: async () => {
          setName("");
          setUsername("");
          setEmail("");
          setPassword("");
          setRole("staff");
          setFormError(null);
          setIsOpen(false);
          const authUtils = utils.auth as unknown as {
            listUsers?: { invalidate: () => Promise<void> | void };
          };
          await authUtils.listUsers?.invalidate();
        },
        onError: (err) => {
          setFormError(err.message);
        },
      })
    : {
        mutate: (_input: {
          name: string | null;
          username?: string;
          email: string | null;
          password: string;
          role: UserRole;
        }) => {
          setFormError("User creation endpoint is not available on the server.");
        },
        isPending: false,
      };

  if (!isOwner) {
    return null;
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    createUser.mutate({
      name: name.trim() || null,
      username: username.trim() || undefined,
      email: email.trim() || null,
      password,
      role,
    });
  };

  return (
    <div className="space-y-4 rounded-lg border p-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold">Users &amp; Roles</h2>
          <p className="text-sm text-muted-foreground">
            Create clinic staff or owner accounts and assign roles.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setFormError(null);
            setIsOpen(true);
          }}
          className="rounded-md bg-black px-3 py-2 text-sm font-medium text-white hover:opacity-90"
        >
          + Add User
        </button>
      </div>

      {/* Existing Users List */}
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading users...</p>
      ) : listError ? (
        <p className="text-sm text-red-600">{listError.message}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-4">Name</th>
                <th className="py-2 pr-4">Username</th>
                <th className="py-2 pr-4">Email</th>
                <th className="py-2 pr-4">Role</th>
              </tr>
            </thead>
            <tbody>
              {usersList?.map((u) => (
                <tr key={u.id} className="border-b last:border-b-0">
                  <td className="py-2 pr-4">{u.name || "—"}</td>
                  <td className="py-2 pr-4">{u.username || "—"}</td>
                  <td className="py-2 pr-4">{u.email || "—"}</td>
                  <td className="py-2 pr-4 font-medium capitalize">{u.role}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add User Modal */}
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-lg">
            <h3 className="text-base font-semibold">Add New User</h3>
            <p className="mt-1 text-xs text-gray-500">
              Provide a username or email address, a password (min 6 chars), and a role.
            </p>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium">Full Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Clinic Receptionist"
                  className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">Username</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. reception_1"
                  className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@example.com"
                  className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">Password *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">Role *</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="mt-1 w-full rounded-md border bg-white px-3 py-2 text-sm"
                >
                  <option value="staff">Staff</option>
                  <option value="owner">Owner</option>
                </select>
              </div>

              {formError && (
                <p className="text-xs font-medium text-red-600">{formError}</p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="rounded-md border px-3 py-2 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createUser.isPending}
                  className="rounded-md bg-black px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  {createUser.isPending ? "Creating..." : "Create User"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}