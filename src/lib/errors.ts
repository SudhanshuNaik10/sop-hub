export class AppError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const unauthorized = () => new AppError(401, "Please sign in.");
/** Used for both "does not exist" and "belongs to another company", so IDs cannot be probed. */
export const notFound = () => new AppError(404, "Not found.");
export const forbidden = () => new AppError(403, "You need the Admin role for this action.");
export const conflict = (message: string) => new AppError(409, message);
export const invalid = (message: string) => new AppError(400, message);
