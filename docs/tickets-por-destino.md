# Tickets por destino

En A bordo, Administración abre el barco correcto y entra en **Tickets, fotos y listas**. Para compras ya recibidas, elige **Ticket de compra recibida**. Para servicios, consumos o mercadería registrada por otro camino, **Gasto sin entrada de stock**. Logística se registra desde Nómade sin tocar existencias. Mientras Pink Flamingo no esté habilitado como embarcación, sus comprobantes sin entrada de stock se imputan como Pink Flamingo desde Nómade. Para sumar existencias al Pink Flamingo hace falta habilitarlo y entrar en ese barco. Nunca se carga su stock a Nómade.

Elegir destino y adjuntar foto. El lector prepara descripción, cantidad, importe de renglón y rubro; los importes ilegibles quedan pendientes. Revisar la foto, los rubros y el total impreso. Descuentos generales, impuestos adicionales y cargos se aplican solo si no estaban ya incluidos en los renglones. El servidor rechaza diferencias de un centavo o más. El gasto queda como un comprobante; el desglose se conserva en la carga y está visible para Administración en el detalle de gastos de las cargas recientes. Los ajustes generales no se prorratean en los rubros. No se agrega otra copia al historial de gastos.

## Prueba antes de usar importes reales

Sin confirmar en producción: probar un supermercado mixto con descuento e impuesto, un ticket de combustible del barco y un flete compartido. Sumar los renglones manualmente, comparar con el impreso y comprobar que alterar un centavo bloquee el guardado. En datos de prueba, confirmar dos veces el mismo ticket: debe quedar un gasto. Comprobar que solo una compra que realmente fue recibida modifica el barco seleccionado, y que Logística no modifica el stock.
