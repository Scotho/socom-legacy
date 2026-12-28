/** `./linked`'s styles, right after the sign-in sheet's (`./app` imports them in that order), where this build has any. */
if (import.meta.env) import.meta.glob('../private/*.css', { eager: true });
