// vitauto1c/index.html SHA-256 e6831793a29017c4ad0a2865d15d345d7541cfaa2e9210e91f4d86ef5fcd3cac
  var ROLES = [
    {id:'manager', title:'Менеджер'},
    {id:'storekeeper', title:'Кладовщик / Сборщик'},
    {id:'chief_mechanic', title:'Главный механик'},
    {id:'admin', title:'Администратор'},
    {id:'supplier', title:'Поставщик'},
    {id:'client', title:'Клиент'},
    {id:'supply', title:'Снабжение'}
  ];

  var ROLE_PROFILES = {
    manager: {
      system:{visible:true, editable:'none'}, doc_flag:{visible:true, editable:'role'}, auto:{visible:true, editable:'none'},
      order_header:{visible:true, editable:'role'}, fact:{visible:true, editable:'role'},
      fact_editable:{visible:true, editable:'role'}, nomenclature:{visible:true, editable:'role'},
      stock:{visible:true, editable:'none'}, status:{visible:true, editable:'none'},
      pricing:{visible:true, editable:'role'}, payment:{visible:true, editable:'role'},
      margin_locked:{visible:true, editable:'none'}, margin_open:{visible:true, editable:'role'},
      extra:{visible:false, editable:'none'}, receipt:{visible:true, editable:'none'},
      comment:{visible:true, editable:'role'}
    },
    storekeeper: {
      system:{visible:true, editable:'none'}, doc_flag:{visible:true, editable:'role'}, auto:{visible:true, editable:'none'},
      order_header:{visible:true, editable:'none'}, fact:{visible:true, editable:'none'},
      fact_editable:{visible:true, editable:'role'}, nomenclature:{visible:true, editable:'role'},
      stock:{visible:true, editable:'role'}, status:{visible:true, editable:'none'},
      pricing:{visible:true, editable:'none'}, payment:{visible:false, editable:'none'},
      margin_locked:{visible:false, editable:'none'}, margin_open:{visible:false, editable:'none'},
      extra:{visible:false, editable:'none'}, receipt:{visible:true, editable:'role'},
      comment:{visible:true, editable:'role'}
    },
    admin: {
      system:{visible:true, editable:'none'}, doc_flag:{visible:true, editable:'role'}, auto:{visible:true, editable:'role'},
      order_header:{visible:true, editable:'role'}, fact:{visible:true, editable:'role'},
      fact_editable:{visible:true, editable:'role'}, nomenclature:{visible:true, editable:'role'},
      stock:{visible:true, editable:'role'}, status:{visible:true, editable:'role'},
      pricing:{visible:true, editable:'role'}, payment:{visible:true, editable:'role'},
      margin_locked:{visible:true, editable:'role'}, margin_open:{visible:true, editable:'role'},
      extra:{visible:true, editable:'role'}, receipt:{visible:true, editable:'role'},
      comment:{visible:true, editable:'role'}
    },
    supplier: {
      system:{visible:false, editable:'none'}, doc_flag:{visible:false, editable:'none'}, auto:{visible:false, editable:'none'},
      order_header:{visible:false, editable:'none'}, fact:{visible:false, editable:'none'},
      fact_editable:{visible:false, editable:'none'}, nomenclature:{visible:true, editable:'none'},
      stock:{visible:false, editable:'none'}, status:{visible:true, editable:'none'},
      pricing:{visible:true, editable:'none'}, payment:{visible:false, editable:'none'},
      margin_locked:{visible:false, editable:'none'}, margin_open:{visible:false, editable:'none'},
      extra:{visible:false, editable:'none'}, receipt:{visible:false, editable:'none'},
      comment:{visible:true, editable:'role'}
    },
    client: {
      system:{visible:false, editable:'none'}, doc_flag:{visible:false, editable:'none'}, auto:{visible:true, editable:'none'},
      order_header:{visible:true, editable:'none'}, fact:{visible:false, editable:'none'},
      fact_editable:{visible:false, editable:'none'}, nomenclature:{visible:true, editable:'none'},
      stock:{visible:false, editable:'none'}, status:{visible:true, editable:'none'},
      pricing:{visible:true, editable:'none'}, payment:{visible:false, editable:'none'},
      margin_locked:{visible:false, editable:'none'}, margin_open:{visible:false, editable:'none'},
      extra:{visible:false, editable:'none'}, receipt:{visible:false, editable:'none'},
      comment:{visible:true, editable:'none'}
    },
    supply: {
      system:{visible:true, editable:'none'}, doc_flag:{visible:true, editable:'role'}, auto:{visible:true, editable:'none'},
      order_header:{visible:true, editable:'none'}, fact:{visible:true, editable:'none'},
      fact_editable:{visible:true, editable:'role'}, nomenclature:{visible:true, editable:'role'},
      stock:{visible:true, editable:'role'}, status:{visible:true, editable:'none'},
      pricing:{visible:true, editable:'none'}, payment:{visible:false, editable:'none'},
      margin_locked:{visible:false, editable:'none'}, margin_open:{visible:false, editable:'none'},
      extra:{visible:false, editable:'none'}, receipt:{visible:true, editable:'role'},
      comment:{visible:true, editable:'role'}
    },
  };
  ROLE_PROFILES.chief_mechanic = ROLE_PROFILES.manager;
