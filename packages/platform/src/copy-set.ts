/**
 * A set read from the copy on the device: all of it in one read, or, when the copy lacks a part, each item on its own.
 *
 * One read the copy never saw sinks a whole set: a project's children's changes are asked only once the set's own read
 * has answered, 5.6 s into Miky's Desk, so a reload in those first seconds left the copy without them and every file of
 * the Screener waited for the relay (PEE-2, peek#488; moved here for every app, 7b1eb4c8). Each item the copy holds
 * whole is answered; the rest are left out, since the copy not holding one says nothing about whether it exists.
 *
 * `missed` says which errors are the copy's miss: any other is thrown. A lone item the copy lacks throws its miss, as
 * the read itself does.
 */
export async function allOrEach<Item, Found extends object>(
  items: readonly Item[],
  read: (items: readonly Item[]) => Promise<Found>,
  missed: (error: unknown) => boolean,
): Promise<Partial<Found>> {
  try {
    return await read(items)
  } catch (error) {
    if (!missed(error) || items.length <= 1) throw error
    const each = await Promise.all(
      items.map((item) =>
        read([item]).catch((alone: unknown): Partial<Found> => {
          if (missed(alone)) return {}
          throw alone
        }),
      ),
    )
    return Object.assign({}, ...each) as Partial<Found>
  }
}
