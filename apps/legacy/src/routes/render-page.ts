/**
 * Renders a view inside the shared layout.
 *
 * Express `res.render` with a callback hands the HTML to the callback and
 * returns nothing, so the inner view must be rendered first and its HTML
 * passed to the layout as `body`.
 */

import type { NextFunction, Response } from 'express';

export function renderPage(
  res: Response,
  next: NextFunction,
  view: string,
  title: string,
  data: Record<string, unknown> = {}
): void {
  res.render(view, data, (viewError, body) => {
    if (viewError) {
      next(viewError);
      return;
    }
    res.render('layout', { title, body }, (layoutError, html) => {
      if (layoutError) {
        next(layoutError);
        return;
      }
      res.send(html);
    });
  });
}
