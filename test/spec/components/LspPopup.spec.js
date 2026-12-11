import { expect } from 'chai';
import { spy, stub } from 'sinon';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { acceptCompletion, currentCompletions, startCompletion } from '@codemirror/autocomplete';
import { EditorView } from '@codemirror/view';
import EventBus from 'diagram-js/lib/core/EventBus';

import PropertiesPanel from 'src/PropertiesPanel';
import LspEntry from 'src/components/entries/LSP/Lsp';
import { LspPopupContext } from 'src/components/entries/LSP/context';
import LspPopupModule from 'src/features/lsp-popup/LspPopupModule';

describe('LSP popup integration', function() {

  let eventBus, popup, webSocket, connections;

  beforeEach(function() {
    class FakeWebSocket extends EventTarget {
      static OPEN = 1;
      readyState = 1;
      messages = [];

      send(raw) {
        const message = JSON.parse(raw);
        this.messages.push(message);

        if (message.method === 'initialize') {
          queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
            data: JSON.stringify({
              jsonrpc: '2.0',
              id: message.id,
              result: { capabilities: { completionProvider: {} } }
            })
          })));
        } else if (message.method === 'textDocument/completion') {
          queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
            data: JSON.stringify({
              jsonrpc: '2.0',
              id: message.id,
              result: [ this.completionItem || {
                label: 'completion',
                textEdit: {
                  range: {
                    start: { line: 0, character: 0 },
                    end: { line: 0, character: 3 }
                  },
                  newText: 'completion'
                }
              } ]
            })
          })));
        }
      }

      close() {}
    }

    connections = [];
    webSocket = stub(window, 'WebSocket').callsFake(() => {
      const connection = new FakeWebSocket();
      connections.push(connection);
      return connection;
    });
    webSocket.OPEN = FakeWebSocket.OPEN;
    eventBus = new EventBus();
    popup = new LspPopupModule(eventBus);
  });

  afterEach(function() {
    cleanup();
    webSocket.restore();
  });


  it('opens and closes an LSP popup with the full document', async function() {
    const container = document.createElement('div');
    document.body.appendChild(container);

    try {
      render(<PropertiesPanel
        element={ { id: 'test' } }
        groups={ [] }
        eventBus={ eventBus }
        lspPopupContainer={ container } />);

      expect(popup.isOpen()).to.equal(false);

      await act(() => popup.open('entry', {
        id: 'entry',
        title: 'Expression',
        value: 'abc',
        prefix: 'context\n',
        suffix: '\nend',
        languageId: 'test',
        serverUri: 'ws://localhost:1234',
        onInput: () => {}
      }));

      expect(popup.isOpen()).to.equal(true);
      expect(container.querySelector('.cm-editor')).to.exist;
      expect(container.querySelector('[role="dialog"]').style.width).to.equal('700px');
      expect(container.querySelector('[role="dialog"]').style.height).to.equal('250px');
      await waitFor(() => {
        const didOpen = connections[0].messages.find(message => message.method === 'textDocument/didOpen');
        expect(didOpen.params.textDocument.text).to.equal('context\nabc\nend');
      });

      await act(() => popup.close());
      expect(popup.isOpen()).to.equal(false);
      expect(container.querySelector('.cm-editor')).to.not.exist;
    } finally {
      container.remove();
    }
  });


  it('removes its popup open listener on unmount', function() {
    const on = spy(eventBus, 'on');
    const off = spy(eventBus, 'off');
    const view = render(<PropertiesPanel element={ { id: 'test' } } groups={ [] } eventBus={ eventBus } />);

    const openListener = on.getCalls().find(call => call.args[0] === 'lspPopup._open').args[1];
    view.unmount();

    expect(off.calledWith('lspPopup._open', openListener)).to.equal(true);
  });


  it('uses the available space beside the properties panel for the popup', function() {
    const rootBounds = stub(document.documentElement, 'getBoundingClientRect')
      .returns({ top: 0, left: 0, height: 900 });
    const container = document.createElement('div');
    container.className = 'bio-properties-panel-container';
    document.body.appendChild(container);
    const panelBounds = stub(container, 'getBoundingClientRect').returns({ left: 1000 });
    const open = spy();

    try {
      const view = render(<LspPopupContext.Provider value={ { open, close: () => {}, source: null } }>
        <LspEntry
          element={ {} }
          id="entry"
          label="Expression"
          debounce={ callback => callback }
          lsp="required"
          getValue={ () => 'abc' }
          setValue={ () => {} }
          languageId="test"
          serverUri="ws://localhost:1234" />
      </LspPopupContext.Provider>, { container });

      fireEvent.click(view.container.querySelector('.bio-properties-panel-open-feel-popup'));

      expect(open.firstCall.args[1].position).to.deep.equal({
        top: 60,
        left: 60,
        width: 880,
        height: 780
      });
    } finally {
      cleanup();
      panelBounds.restore();
      rootBounds.restore();
      container.remove();
    }
  });


  it('applies the requested popup dimensions', async function() {
    const container = document.createElement('div');
    document.body.appendChild(container);

    try {
      render(<PropertiesPanel
        element={ { id: 'test' } }
        groups={ [] }
        eventBus={ eventBus }
        lspPopupContainer={ container } />);

      await act(() => popup.open('entry', {
        id: 'entry',
        title: 'Expression',
        value: 'abc',
        position: { top: 60, left: 60, width: 880, height: 780 },
        languageId: 'test',
        serverUri: 'ws://localhost:1234',
        onInput: () => {}
      }));

      const dialog = container.querySelector('[role="dialog"]');
      expect(dialog.style.width).to.equal('880px');
      expect(dialog.style.height).to.equal('780px');
    } finally {
      cleanup();
      container.remove();
    }
  });


  it('reports connection errors without opening an extra connection', async function() {
    const view = render(<LspEntry
      element={ {} }
      id="entry"
      label="Expression"
      debounce={ callback => callback }
      lsp="required"
      getValue={ () => 'abc' }
      setValue={ () => {} }
      languageId="test"
      serverUri="ws://localhost:1234" />);

    expect(connections).to.have.length(1);
    await act(() => connections[0].dispatchEvent(new Event('error')));

    expect(view.container.querySelector('.bio-properties-panel-error').textContent)
      .to.equal("WebSocket connection to 'ws://localhost:1234' failed.");
  });


  it('does not toggle the editor while disabled or the popup is open', function() {
    const setValue = spy();
    const props = {
      element: {},
      id: 'entry',
      label: 'Expression',
      debounce: callback => callback,
      lsp: 'optional',
      getValue: () => 'abc',
      setValue,
      languageId: 'test',
      serverUri: 'ws://localhost:1234'
    };

    const view = render(<LspEntry { ...props } disabled />);
    fireEvent.click(view.container.querySelector('.bio-properties-panel-feel-icon'));
    expect(setValue.called).to.equal(false);

    view.rerender(<LspPopupContext.Provider value={ { source: 'entry', close: () => {} } }>
      <LspEntry { ...props } getValue={ () => '=abc' } />
    </LspPopupContext.Provider>);
    fireEvent.click(view.container.querySelector('.bio-properties-panel-feel-icon'));

    expect(setValue.called).to.equal(false);
    expect(view.container.querySelector('.cm-editor')).to.exist;
    expect(view.container.querySelector('.bio-properties-panel-open-feel-popup')).to.not.exist;
  });


  it('removes the LSP prefix from the value when the editor is disposed', function() {
    const setValue = spy();
    const view = render(<LspEntry
      element={ {} }
      id="entry"
      label="Expression"
      debounce={ callback => callback }
      lsp="optional"
      getValue={ () => '=abc' }
      setValue={ setValue }
      languageId="test"
      serverUri="ws://localhost:1234" />);

    view.unmount();

    expect(setValue.calledWith('abc', null)).to.equal(true);
  });


  it('updates an externally changed value without writing it back', function() {
    const setValue = spy();
    const element = {};
    const props = {
      element,
      id: 'entry',
      label: 'Expression',
      debounce: callback => callback,
      lsp: 'optional',
      setValue,
      languageId: 'test',
      serverUri: 'ws://localhost:1234'
    };
    const view = render(<LspEntry { ...props } getValue={ () => 'before' } />);

    view.rerender(<LspEntry { ...props } getValue={ () => 'after' } />);

    expect(view.container.querySelector('input').value).to.equal('after');
    expect(setValue.called).to.equal(false);
  });


  it('trims a plain value on blur', async function() {
    const setValue = spy();
    const view = render(<LspEntry
      element={ {} }
      id="entry"
      label="Expression"
      debounce={ callback => callback }
      lsp="optional"
      getValue={ () => '  abc  ' }
      setValue={ setValue }
      languageId="test"
      serverUri="ws://localhost:1234" />);

    const input = view.container.querySelector('input');
    await act(() => {
      input.focus();
      input.blur();
    });

    expect(setValue.calledWith('abc', null)).to.equal(true);
    expect(view.container.querySelector('input').value).to.equal('abc');
  });


  it('places the cursor after accepted language-server completion', async function() {
    const view = render(<LspEntry
      element={ {} }
      id="entry"
      label="Expression"
      debounce={ callback => callback }
      lsp="required"
      getValue={ () => 'foo' }
      setValue={ () => {} }
      languageId="test"
      serverUri="ws://localhost:1234" />);

    const editor = EditorView.findFromDOM(view.container.querySelector('.cm-editor'));
    await waitFor(() => {
      expect(connections[0].messages.some(message => message.method === 'textDocument/didOpen')).to.equal(true);
    });

    editor.dispatch({ selection: { anchor: 3 } });
    startCompletion(editor);
    await waitFor(() => expect(currentCompletions(editor.state)).to.have.length(1));
    await waitFor(() => expect(acceptCompletion(editor)).to.equal(true));

    expect(editor.state.doc.toString()).to.equal('completion');
    expect(editor.state.selection.main.head).to.equal('completion'.length);
  });


  it('places the cursor after a completion that replaces the rest of a word', async function() {
    const view = render(<LspEntry
      element={ {} }
      id="entry"
      label="Expression"
      debounce={ callback => callback }
      lsp="required"
      getValue={ () => 'foooo' }
      setValue={ () => {} }
      languageId="test"
      serverUri="ws://localhost:1234" />);

    const editor = EditorView.findFromDOM(view.container.querySelector('.cm-editor'));
    connections[0].completionItem = {
      label: 'completion',
      textEdit: {
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 5 }
        },
        newText: 'completion'
      }
    };
    await waitFor(() => {
      expect(connections[0].messages.some(message => message.method === 'textDocument/didOpen')).to.equal(true);
    });

    editor.dispatch({ selection: { anchor: 3 } });
    startCompletion(editor);
    await waitFor(() => expect(currentCompletions(editor.state)).to.have.length(1));
    await waitFor(() => expect(acceptCompletion(editor)).to.equal(true));

    expect(editor.state.doc.toString()).to.equal('completion');
    expect(editor.state.selection.main.head).to.equal('completion'.length);
  });


  it('accounts for additional edits before the completed word', async function() {
    const view = render(<LspEntry
      element={ {} }
      id="entry"
      label="Expression"
      debounce={ callback => callback }
      lsp="required"
      getValue={ () => 'abc xyz end' }
      setValue={ () => {} }
      languageId="test"
      serverUri="ws://localhost:1234" />);

    const editor = EditorView.findFromDOM(view.container.querySelector('.cm-editor'));
    connections[0].completionItem = {
      label: 'completion',
      textEdit: {
        range: {
          start: { line: 0, character: 4 },
          end: { line: 0, character: 7 }
        },
        newText: 'completion'
      },
      additionalTextEdits: [ {
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 0 }
        },
        newText: 'x '
      } ]
    };
    await waitFor(() => {
      expect(connections[0].messages.some(message => message.method === 'textDocument/didOpen')).to.equal(true);
    });

    editor.dispatch({ selection: { anchor: 6 } });
    startCompletion(editor);
    await waitFor(() => expect(currentCompletions(editor.state)).to.have.length(1));
    await waitFor(() => expect(acceptCompletion(editor)).to.equal(true));

    expect(editor.state.doc.toString()).to.equal('x abc completion end');
    expect(editor.state.selection.main.head).to.equal('x abc completion'.length);
  });

});
