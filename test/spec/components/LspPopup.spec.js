import { expect } from 'chai';
import { spy, stub } from 'sinon';
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import EventBus from 'diagram-js/lib/core/EventBus';

import PropertiesPanel from 'src/PropertiesPanel';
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
              result: { capabilities: {} }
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

});
