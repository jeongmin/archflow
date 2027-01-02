# Archflow

Archflow keeps an architecture or flow diagram in a single YAML file: you write the boxes and how they connect, and the engine places them. It is built for diagrams that people and AI agents edit in turns. `archflow check` reports crossings, overlaps and text overflow with a hint for each, so an agent can fix its own drawing. This package holds the command line tool and the MCP server.

![An online store order flow drawn by Archflow from a YAML file without coordinates](https://raw.githubusercontent.com/jeongmin/archflow/main/docs/assets/readme/shop.en.png)

## Use it

Node.js 20 or later is required.

```bash
npx @anitoy/archflow check my.arch.yaml      # without installing

npm i -g @anitoy/archflow                    # or install the archflow and archflow-mcp commands
archflow check  my.arch.yaml --png out.png
archflow export my.arch.yaml --svg out.svg --html out.html
archflow export my.arch.yaml --png out.png --theme both   # light and dark, with a <picture> element for a README
archflow --help
```

The smallest useful document:

```yaml
version: 1
nodes:
  - {id: user, label: User, variant: external}
  - {id: api,  label: API server}
  - {id: db,   label: PostgreSQL, variant: storage}
edges:
  - "user -> api : | request"
  - "api -> db : | query"
```

## AI agents (MCP)

Register the server with Claude Code:

```bash
claude mcp add --scope user archflow -- npx -y @anitoy/archflow mcp
```

Other MCP clients run the same command, `npx -y @anitoy/archflow mcp`, on stdio. The server has tools to read, render, write and patch a diagram.

## Everything else

The visual editor runs in the browser, with nothing to install: <https://jeongmin.github.io/archflow/>

The syntax guide, examples and the source are on GitHub: <https://github.com/jeongmin/archflow>

## License

MIT. The bundled AWS architecture icons and brand logos have their own terms; see `THIRD_PARTY_NOTICES.md` in this package.
