// Hosted games for the XRoar Online launcher on this site.
// Each entry is started by xroar-ui.js with the settings below.
//
// tv_input values (XRoar 1.13.1): 0 = S-Video/composite, 1 = Composite (blue-red),
// 2 = Composite (red-blue), 3 = RGB.
// joy: 'right' or 'left' binds the onscreen/virtual joystick to that CoCo port.

const games = [
	{
		id: 'sudoku',
		name: 'Sudoku 2.1',
		author: 'Alex Gayer',
		disk: 'games/sudoku.dsk',
		machine: 'coco3',
		cart: 'rsdos',
		tv_input: 3,
		joy: null,
		basic: 'RUN"SUDOKU"\r',
		hint: 'Sudoku 2.1: press E, M, H, X, S or I, then move with the arrow keys or WASD, type 1-9, and clear with 0 or SPACE.',
	},
	{
		id: 'seabattle',
		name: 'Sea Battle',
		author: 'Alex Gayer',
		disk: 'games/seabattl.dsk',
		machine: 'coco3',
		cart: 'rsdos',
		// PMODE 4 "hybrid" art: the title picture is drawn for NTSC composite
		// artifact colours (blue/orange). On RGB it is plain black and white.
		tv_input: 1,
		joy: null,
		basic: 'RUN"MAIN"\r',
		hint: 'Sea Battle: press any key, then WASD moves, R rotates, SPACE places a ship, P auto-places; fire with SPACE.',
	},
	{
		id: 'trogdor',
		name: 'Trogdor',
		author: 'Alex Gayer',
		disk: 'games/trogdor.dsk',
		machine: 'coco3',
		cart: 'rsdos',
		tv_input: 3,
		joy: 'right',
		basic: 'DOS\r',
		hint: 'Trogdor: arrows/WASD or the right joystick move, SPACE or button A burninates, P or button B pauses, ENTER/SPACE starts.',
	},
];
