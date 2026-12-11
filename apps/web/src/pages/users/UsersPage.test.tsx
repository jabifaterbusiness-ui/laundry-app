import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { UsersPage } from "./UsersPage.js";
import {
  activateUser,
  createUser,
  deactivateUser,
  deleteUser,
  listBranches,
  listUsers,
  updateUser,
} from "../../lib/users-api.js";

vi.mock("../../lib/users-api.js", () => ({
  activateUser: vi.fn(),
  createUser: vi.fn(),
  deactivateUser: vi.fn(),
  deleteUser: vi.fn(),
  listBranches: vi.fn(),
  listUsers: vi.fn(),
  updateUser: vi.fn(),
}));

let mockUser = {
  id: "manager-1",
  fullName: "Jane Manager",
  email: "jane@example.com",
  username: "jane.manager",
  role: "Branch Manager",
  securityRole: "BRANCH_MANAGER",
  businessId: "business-1",
  branches: [],
  permissions: [
    "users.view",
    "users.create",
    "users.update",
    "users.delete",
  ],
};

vi.mock("../../state/auth-store.js", () => ({
  useAuthStore: (selector: (state: {
    user: typeof mockUser;
    accessToken: string;
  }) => unknown) =>
    selector({
      user: mockUser,
      accessToken: "token",
    }),
}));

const mockedListUsers = vi.mocked(listUsers);
const mockedListBranches = vi.mocked(listBranches);
const mockedCreateUser = vi.mocked(createUser);
const mockedUpdateUser = vi.mocked(updateUser);
const mockedActivateUser = vi.mocked(activateUser);
const mockedDeactivateUser = vi.mocked(deactivateUser);
const mockedDeleteUser = vi.mocked(deleteUser);

const users: import("../../lib/users-api.js").ManagedUser[] = [
  {
    id: "staff-1",
    email: "john@example.com",
    username: "john.staff",
    fullName: "John Staff",
    role: "Laundry Supervisor",
    securityRole: "STAFF",
    staffLoginLogoutTime: null,
    staffLoginResumeAtLocal: null,
    staffLoginRestrictionExempt: false,
    isActive: true,
    businessId: "business-1",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    branches: [],
  },
  {
    id: "staff-2",
    email: "inactive@example.com",
    username: null,
    fullName: "Inactive Staff",
    role: "Cashier",
    isActive: false,
    businessId: "business-1",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    branches: [],
  },
];

function renderUsers() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <UsersPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();

  mockUser = {
    id: "manager-1",
    fullName: "Jane Manager",
    email: "jane@example.com",
    username: "jane.manager",
    role: "Branch Manager",
    securityRole: "BRANCH_MANAGER",
    businessId: "business-1",
    branches: [],
    permissions: [
      "users.view",
      "users.create",
      "users.update",
      "users.delete",
    ],
  };

  mockedListUsers.mockResolvedValue(users);
  mockedListBranches.mockResolvedValue([]);
  mockedCreateUser.mockResolvedValue(users.find(({ id }) => id === "staff-1")!);
  mockedUpdateUser.mockResolvedValue(users.find(({ id }) => id === "staff-1")!);
  mockedActivateUser.mockResolvedValue(users.find(({ id }) => id === "staff-2")!);
  mockedDeactivateUser.mockResolvedValue(users.find(({ id }) => id === "staff-1")!);
  mockedDeleteUser.mockResolvedValue(users.find(({ id }) => id === "staff-1")!);
});

describe("UsersPage", () => {
  it("renders custom user roles", async () => {
    renderUsers();

    expect(
      await screen.findByText("Laundry Supervisor"),
    ).toBeInTheDocument();
    expect(screen.getByText("Cashier")).toBeInTheDocument();
  });

  it("shows managed usernames when present", async () => {
    renderUsers();

    const johnRow = await screen.findByRole("row", {
      name: /John Staff john@example.com — john\.staff Laundry Supervisor/i,
    });

    expect(within(johnRow).getByText("john.staff")).toBeInTheDocument();
  });

  it("includes the custom role when creating a user", async () => {
    renderUsers();

    await screen.findByText("Laundry Supervisor");

    fireEvent.click(screen.getByRole("button", { name: "New user" }));

    fireEvent.change(screen.getByLabelText("Role"), {
      target: { value: "Operations Supervisor" },
    });

    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "New Staff" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "new@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "new.staff" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Password123!" },
    });


    fireEvent.click(
      screen.getByRole("button", { name: /create user/i }),
    );

    await waitFor(() => {
      expect(mockedCreateUser).toHaveBeenCalledWith(
        expect.objectContaining({
          username: "new.staff",
          role: "Operations Supervisor",
        }),
        "token",
      );
    });
  });

  it("clears a new user's password after a failed create request", async () => {
    mockedCreateUser.mockRejectedValueOnce(new Error("Unable to create user"));
    renderUsers();

    await screen.findByText("Laundry Supervisor");
    fireEvent.click(screen.getByRole("button", { name: "New user" }));
    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "New Staff" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "new@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Role"), {
      target: { value: "Cashier" },
    });

    const passwordInput = screen.getByLabelText("Password");
    fireEvent.change(passwordInput, { target: { value: "Password123!" } });
    fireEvent.click(screen.getByRole("button", { name: /create user/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to create user. Please try again.",
    );
    expect(passwordInput).toHaveValue("");
  });

  it("clears a new user's password as the create request starts", async () => {
    mockedCreateUser.mockImplementationOnce(() => new Promise(() => {}));
    renderUsers();
    await screen.findByText("Laundry Supervisor");
    fireEvent.click(screen.getByRole("button", { name: "New user" }));
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "New Staff" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@example.com" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "Cashier" } });
    const passwordInput = screen.getByLabelText("Password");
    fireEvent.change(passwordInput, { target: { value: "Password123!" } });
    fireEvent.click(screen.getByRole("button", { name: /create user/i }));
    await waitFor(() => expect(mockedCreateUser).toHaveBeenCalled());
    expect(mockedCreateUser).toHaveBeenCalledWith(
      expect.objectContaining({ password: "Password123!" }),
      "token",
    );
    expect(passwordInput).toHaveValue("");
  });

  it("clears the staff password input when the page unmounts", async () => {
    const view = renderUsers();
    await screen.findByText("Laundry Supervisor");
    fireEvent.click(screen.getByRole("button", { name: "New user" }));
    const passwordInput = screen.getByLabelText("Password") as HTMLInputElement;
    fireEvent.change(passwordInput, { target: { value: "Password123!" } });

    view.unmount();
    expect(passwordInput.value).toBe("");
  });

  it("saves staff-specific login time and resume exceptions", async () => {
    renderUsers();

    fireEvent.click(await screen.findByRole("button", { name: "John Staff" }));
    const logout = screen.getByLabelText("Staff daily logout time (optional)");
    const resume = screen.getByLabelText("Block until (business-local date and time)");

    fireEvent.change(logout, { target: { value: "21:00" } });
    fireEvent.change(resume, { target: { value: "2026-12-15T08:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(mockedUpdateUser).toHaveBeenCalledWith(
        "staff-1",
        expect.objectContaining({
          staffLoginLogoutTime: "21:00",
          staffLoginResumeAtLocal: "2026-12-15T08:00",
          staffLoginRestrictionExempt: false,
        }),
        "token",
      );
    });
  });

  it("clears a replacement password after a failed user update", async () => {
    mockedUpdateUser.mockRejectedValueOnce(new Error("Unable to update user"));
    renderUsers();

    const userButton = await screen.findByRole("button", { name: "John Staff" });
    fireEvent.click(userButton);

    const passwordInput = screen.getByLabelText("Password");
    fireEvent.change(passwordInput, { target: { value: "Replacement123!" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to update user. Please try again.",
    );
    expect(passwordInput).toHaveValue("");
  });

  it("passes the captured update payload while clearing the visible password", async () => {
    mockUser = {
      ...mockUser,
      securityRole: "BUSINESS_OWNER",
    };
    mockedListBranches.mockResolvedValue([{
      id: "branch-1",
      businessId: "business-1",
      name: "Central Branch",
      address: null,
      isActive: true,
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
    }]);

    let resolveUpdate!: (user: import("../../lib/users-api.js").ManagedUser) => void;
    mockedUpdateUser.mockImplementationOnce(() => new Promise((resolve) => {
      resolveUpdate = resolve;
    }));
    renderUsers();

    fireEvent.click(await screen.findByRole("button", { name: "John Staff" }));
    await screen.findByLabelText("Central Branch");
    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "  John Revised  " },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "  john.revised@example.com  " },
    });
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "  john.revised  " },
    });
    fireEvent.change(screen.getByLabelText("Role"), {
      target: { value: "  Cashier  " },
    });
    fireEvent.click(screen.getByLabelText("Central Branch"));
    const passwordInput = screen.getByLabelText("Password");
    fireEvent.change(passwordInput, { target: { value: "Replacement123!" } });
    fireEvent.submit(screen.getByLabelText("Full name").closest("form")!);

    await waitFor(() => expect(mockedUpdateUser).toHaveBeenCalledWith(
      "staff-1",
      {
        fullName: "John Revised",
        email: "john.revised@example.com",
        username: "john.revised",
        password: "Replacement123!",
        role: "Cashier",
        branchIds: ["branch-1"],
        staffLoginLogoutTime: null,
        staffLoginResumeAtLocal: null,
        staffLoginRestrictionExempt: false,
      },
      "token",
    ));
    expect(passwordInput).toHaveValue("");

    resolveUpdate(users[0]!);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Edit user" })).not.toBeInTheDocument());
  });

  it("shows the delete action only with users.delete permission", async () => {
    const firstRender = renderUsers();

    await screen.findByText("Laundry Supervisor");

    expect(
      screen.getAllByRole("button", { name: "Delete" }).length,
    ).toBeGreaterThan(0);

    firstRender.unmount();

    mockUser = {
      ...mockUser,
      permissions: ["users.view", "users.update"],
    };

    renderUsers();

    const johnRow = await screen.findByRole("row", {
      name: /John Staff john@example.com — john\.staff Laundry Supervisor/,
    });

    expect(
      within(johnRow).queryByRole("button", { name: "Delete" }),
    ).not.toBeInTheDocument();
  });

  it("does not offer the current user a delete action", async () => {
    const johnStaff = users.find(({ id }) => id === "staff-1")!;
    mockedListUsers.mockResolvedValue([
      {
        ...johnStaff,
        id: "manager-1",
        fullName: "Jane Manager",
      },
    ]);

    renderUsers();

    await screen.findByText("Jane Manager");

    expect(
      screen.queryByRole("button", { name: "Delete" }),
    ).not.toBeInTheDocument();
  });

  it("deletes a managed user after confirmation", async () => {
    const confirmSpy = vi
      .spyOn(window, "confirm")
      .mockReturnValue(true);
    const promptSpy = vi
      .spyOn(window, "prompt")
      .mockReturnValue("routine test deletion");

    renderUsers();

    await screen.findByText("John Staff");

    const johnRow = screen.getByRole("row", {
      name: /John Staff john@example.com — john\.staff Laundry Supervisor/i,
    });

    fireEvent.click(
      within(johnRow).getByRole("button", { name: "Delete" }),
    );

    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalled();
      expect(promptSpy).toHaveBeenCalled();
      expect(mockedDeleteUser).toHaveBeenCalledWith(
        "staff-1",
        "routine test deletion",
        "token",
      );
    });

    confirmSpy.mockRestore();
    promptSpy.mockRestore();
  });

  it("supports activation and deactivation controls", async () => {
    const promptSpy = vi
      .spyOn(window, "prompt")
      .mockReturnValue("routine test deactivation");

    renderUsers();

    await screen.findByText("John Staff");

    fireEvent.click(
      screen.getByRole("button", { name: "Deactivate" }),
    );

    await waitFor(() => {
      expect(promptSpy).toHaveBeenCalled();
      expect(mockedDeactivateUser).toHaveBeenCalledWith(
        "staff-1",
        "routine test deactivation",
        "token",
      );
    });

    promptSpy.mockRestore();
  });
});
